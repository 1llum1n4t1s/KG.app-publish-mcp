#!/usr/bin/env bun
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AppleClient } from './apple/client.js';
import { GoogleClient } from './google/client.js';
import { formatGoogleApiError, GOOGLE_NOT_CONFIGURED_MESSAGE } from './google/errors.js';
import { appleTools } from './apple/tools.js';
import { formatAppleResult, redactSecretText } from './apple/compact.js';
import { googleTools } from './google/tools.js';
import { loadSavedGoogleToken } from './auth.js';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { z } from 'zod';
import { tCli } from './i18n.js';
import type { ToolDef } from './tool-def.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));

const server = new McpServer({
  name: 'app-publish-mcp',
  version: pkg.version,
});

// ── Initialize clients from env ──
let appleClient: AppleClient | null = null;
let googleClient: GoogleClient | null = null;
let googleAuthMethod: 'service_account' | 'oauth2' | 'saved_token' | 'none' = 'none';

const appleKeyId = process.env.APPLE_KEY_ID;
const appleIssuerId = process.env.APPLE_ISSUER_ID;
const appleP8Path = process.env.APPLE_P8_PATH;

if (appleKeyId && appleIssuerId && appleP8Path) {
  appleClient = new AppleClient({
    keyId: appleKeyId,
    issuerId: appleIssuerId,
    p8Path: appleP8Path,
    vendorNumber: process.env.APPLE_VENDOR_NUMBER,
  });
}

// Google auth: env vars > saved token file (~/.app-publish-mcp/google.json)
const googleSaPath = process.env.GOOGLE_SERVICE_ACCOUNT_PATH;
const googleClientId = process.env.GOOGLE_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
const googleRefreshToken = process.env.GOOGLE_REFRESH_TOKEN;

if (googleSaPath) {
  googleClient = new GoogleClient({ serviceAccountPath: googleSaPath });
  googleAuthMethod = 'service_account';
} else if (googleClientId && googleClientSecret && googleRefreshToken) {
  googleClient = new GoogleClient({ clientId: googleClientId, clientSecret: googleClientSecret, refreshToken: googleRefreshToken });
  googleAuthMethod = 'oauth2';
} else {
  // Auto-load from saved token file
  const saved = loadSavedGoogleToken();
  if (saved) {
    googleClient = new GoogleClient({ clientId: saved.clientId, clientSecret: saved.clientSecret, refreshToken: saved.refreshToken });
    googleAuthMethod = 'saved_token';
  }
}

/**
 * プラットフォームのツール群を共通の形で登録する。
 * - client が未設定なら notConfiguredText を isError で返す（ツール自体は常に一覧へ載せる）。
 * - 成功結果は整形済み JSON、例外は `Error: ` + describeError(err) のテキストへ変換する。
 * client は起動時の環境変数から一度だけ決まり、以後は再代入されないため値で受け取る。
 * 応答テキストは AI アシスタントとの契約なので、プラットフォームごとの文言・整形関数を呼び出し側で固定する。
 */
function registerTools<C>(
  target: McpServer,
  tools: readonly ToolDef<C>[],
  client: C | null,
  notConfiguredText: string,
  describeError: (err: any) => string,
  // Platform-specific result shaping applied before serialization (identity by default).
  formatResult: (result: any) => any = result => result,
): void {
  for (const tool of tools) {
    // 完全な ZodObject を渡す（.shape だと SDK が作り直し、superRefine の相互制約が MCP 経由で落ちる）。
    // strict: 知らない引数（綴り違い・未対応の指定）を黙って捨てると、効いていない指定が成功に見えるため入力エラーにする。
    target.registerTool(tool.name, { description: tool.description, inputSchema: tool.schema.strict() }, async (args: any) => {
      if (!client) {
        return {
          content: [{ type: 'text' as const, text: notConfiguredText }],
          isError: true,
        };
      }
      try {
        const result = await tool.handler(client, args);
        return { content: [{ type: 'text' as const, text: JSON.stringify(formatResult(result), null, 2) }] };
      } catch (err: unknown) {
        return { content: [{ type: 'text' as const, text: `Error: ${describeError(err)}` }], isError: true };
      }
    });
  }
}

// ── Register Apple / Google tools（登録順は Apple → Google で固定） ──
registerTools(
  server,
  appleTools,
  appleClient,
  'Apple client not configured. Set APPLE_KEY_ID, APPLE_ISSUER_ID, APPLE_P8_PATH env vars.',
  // Error 以外が throw された場合の文面も従来どおりにするため、正規化せず message をそのまま読む。
  err => redactSecretText(err.message),
  // Drop JSON:API links nobody can use as input (keeps data, meta and paging links)
  // and mask secrets such as demoAccountPassword before the text reaches the client.
  formatAppleResult,
);
registerTools(server, googleTools, googleClient, GOOGLE_NOT_CONFIGURED_MESSAGE, formatGoogleApiError);

// ── Prompts ──

server.registerPrompt(
  'app_release_checklist',
  {
    description: 'Guided checklist for releasing an app update on iOS and/or Android. Walks through each step from version creation to submission.',
    argsSchema: {
      platform: z.enum(['ios', 'android', 'both']).describe('Target platform(s) for the release'),
      appId: z.string().describe('App ID (Apple App ID or Android package name)'),
      version: z.string().describe('Version string to release (e.g. 1.2.0)'),
    },
  },
  ({ platform, appId, version }) => ({
    messages: [
      {
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: [
            `Guide me through releasing version ${version} for app ${appId} on ${platform === 'both' ? 'iOS and Android' : platform === 'ios' ? 'iOS' : 'Android'}.`,
            '',
            platform === 'ios' || platform === 'both' ? [
              '## iOS Release Checklist',
              '1. Use apple_list_apps to verify the app exists and get the app ID',
              '2. Use apple_list_builds to check for an uploaded build matching this version',
              '3. Use apple_create_version to create a new App Store version',
              '4. Use apple_list_version_localizations to get existing localizations',
              '5. Use apple_update_version_localization to update whatsNew / release notes for each locale',
              '6. Use apple_assign_build to attach the build to the version',
              '7. Use apple_update_review_detail to set reviewer contact info and demo account if needed',
              '8. Use apple_get_app_info to get the appInfoId, then apple_get_age_rating to verify age rating is correct; answer frequency and true/false questions that are still null (e.g. socialMedia) with apple_update_age_rating, because Apple can reject the submission for them; kidsAgeBand, the rating overrides, the GRAC number and the info URL are optional and may stay null',
              '9. Use apple_submit_for_review to submit for App Review; pass submissionId for an existing prepared submission (all its items are submitted). If a submit response fails, check its state and reuse the same submissionId.',
              '10. If the version uses releaseType MANUAL, it stays unpublished after approval: once apple_list_versions shows PENDING_DEVELOPER_RELEASE, confirm with me and use apple_release_version',
              '',
            ].join('\n') : '',
            platform === 'android' || platform === 'both' ? [
              '## Android Release Checklist',
              '1. Use google_create_edit to start an edit session',
              '2. Use google_get_details to verify app details are current',
              '3. Use google_list_listings to check store listings across languages',
              '4. Use google_update_listing to update titles / descriptions for each language if needed',
              '5. Use google_upload_bundle to upload the .aab if not already uploaded',
              '6. Use google_create_release with releaseNotes for each language and explicit status=completed for a full rollout, or status=inProgress plus userFraction for a staged production rollout; draft only saves an unpublished release',
              '7. Use google_validate_edit to check for errors before committing',
              '8. Use google_commit_edit to commit the edit, then report publication only if the release status is completed or inProgress (draft remains unpublished)',
              '',
            ].join('\n') : '',
            'For each step, confirm the result before proceeding. Report any errors and suggest fixes.',
          ].filter(Boolean).join('\n'),
        },
      },
    ],
  }),
);

server.registerPrompt(
  'app_store_optimization',
  {
    description: 'App Store Optimization (ASO) review — analyzes current listing metadata and provides actionable improvement recommendations for both iOS and Android.',
    argsSchema: {
      platform: z.enum(['ios', 'android']).describe('Which platform to review'),
      appId: z.string().describe('App ID (Apple App ID) or Android package name'),
    },
  },
  ({ platform, appId }) => ({
    messages: [
      {
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: [
            `Perform an App Store Optimization (ASO) audit for ${appId} on ${platform === 'ios' ? 'iOS App Store' : 'Google Play Store'}.`,
            '',
            platform === 'ios' ? [
              'Steps:',
              `1. Use apple_get_app with appId="${appId}" to get overall app info`,
              `2. Use apple_get_app_info with appId="${appId}" to check categories`,
              `3. Use apple_list_versions with appId="${appId}" to find the latest live version`,
              '4. Use apple_list_version_localizations to get all localized metadata',
              '5. Use apple_list_screenshot_sets for each localization to verify screenshots exist',
              `6. Use apple_list_reviews with appId="${appId}" and sort="-createdDate" to get recent reviews`,
            ].join('\n') : [
              'Steps:',
              `1. Use google_create_edit with packageName="${appId}" to start an edit session`,
              `2. Use google_get_details to check app details (contact info, default language)`,
              `3. Use google_list_listings to get all localized store listings`,
              `4. For each listing language, use google_get_listing to get full title, short/full description`,
              `5. Use google_list_images for each language to check screenshots, feature graphic, icon`,
              `6. Use google_list_reviews with packageName="${appId}" to get recent reviews`,
              '7. Use google_delete_edit to discard the edit session (read-only audit)',
            ].join('\n'),
            '',
            'Analyze and report:',
            '- **Title**: Is it keyword-rich and within character limits?',
            '- **Description**: Does it include relevant keywords? Is it compelling?',
            '- **Keywords** (iOS only): Are they well-optimized?',
            '- **Screenshots**: Are all required device sizes covered? Are they high quality?',
            '- **Localization coverage**: Which languages are missing?',
            '- **Recent reviews**: Common complaints or praise themes?',
            '- **Recommendations**: Specific actionable improvements ranked by impact',
          ].join('\n'),
        },
      },
    ],
  }),
);

// ── Resources ──

server.registerResource(
  'config',
  'app-publish://config',
  {
    description: 'Current server configuration — shows which platform accounts (Apple / Google) are connected and their auth method.',
    mimeType: 'application/json',
  },
  async () => {
    const config: Record<string, any> = {
      server: {
        name: 'app-publish-mcp',
        version: pkg.version,
      },
      apple: {
        connected: !!appleClient,
        keyId: appleKeyId ? `${appleKeyId.slice(0, 4)}...` : null,
        issuerId: appleIssuerId ? `${appleIssuerId.slice(0, 8)}...` : null,
        vendorNumber: process.env.APPLE_VENDOR_NUMBER ? 'set' : null,
      },
      google: {
        connected: !!googleClient,
        authMethod: googleAuthMethod,
      },
      tools: {
        apple: appleTools.length,
        google: googleTools.length,
        total: appleTools.length + googleTools.length,
      },
    };

    return {
      contents: [
        {
          uri: 'app-publish://config',
          mimeType: 'application/json',
          text: JSON.stringify(config, null, 2),
        },
      ],
    };
  },
);

server.registerResource(
  'supported-platforms',
  'app-publish://supported-platforms',
  {
    description: 'List of all supported tools grouped by platform and category with their descriptions.',
    mimeType: 'application/json',
  },
  async () => {
    const platforms = {
      apple: {
        name: 'Apple App Store Connect',
        configured: !!appleClient,
        tools: appleTools.map(t => ({ name: t.name, description: t.description })),
      },
      google: {
        name: 'Google Play Console',
        configured: !!googleClient,
        tools: googleTools.map(t => ({ name: t.name, description: t.description })),
      },
    };

    return {
      contents: [
        {
          uri: 'app-publish://supported-platforms',
          mimeType: 'application/json',
          text: JSON.stringify(platforms, null, 2),
        },
      ],
    };
  },
);

// ── Start ──
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const status = (client: unknown): string => tCli(client ? 'server.statusOk' : 'server.statusNa');
  console.error(tCli('server.running', { apple: status(appleClient), google: status(googleClient) }));
}

main().catch((err) => {
  console.error(tCli('server.fatal'), err);
  process.exit(1);
});

// ── Smithery Sandbox ──

export function createSandboxServer() {
  const sandbox = new McpServer({
    name: 'app-publish-mcp',
    version: pkg.version,
  });

  // Smithery のスキャン用に、全ツールを固定応答 'sandbox' で登録する（順序は Apple → Google）
  for (const tool of [...appleTools, ...googleTools]) {
    sandbox.registerTool(tool.name, { description: tool.description, inputSchema: tool.schema.strict() }, async () => {
      return { content: [{ type: 'text' as const, text: 'sandbox' }] };
    });
  }

  sandbox.registerPrompt(
    'app_release_checklist',
    {
      description: 'Guided checklist for releasing an app update on iOS and/or Android.',
      argsSchema: {
        platform: z.enum(['ios', 'android', 'both']).describe('Target platform(s)'),
        appId: z.string().describe('App ID'),
        version: z.string().describe('Version string'),
      },
    },
    ({ platform, appId, version }) => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: `Release ${version} for ${appId} on ${platform}.` } }],
    }),
  );

  sandbox.registerPrompt(
    'app_store_optimization',
    {
      description: 'App Store Optimization (ASO) review.',
      argsSchema: {
        platform: z.enum(['ios', 'android']).describe('Which platform to review'),
        appId: z.string().describe('App ID or package name'),
      },
    },
    ({ platform, appId }) => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: `ASO audit for ${appId} on ${platform}.` } }],
    }),
  );

  return sandbox;
}
