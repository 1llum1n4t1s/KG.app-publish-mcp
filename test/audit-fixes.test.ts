import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// 英語のメッセージを検証するため、CLI の言語を固定する（開発機のロケールに依存させない）。
process.env.APP_PUBLISH_MCP_LANGUAGE = 'en';
import { AppleApiError, AppleClient } from '../src/apple/client.js';
import { appleTools } from '../src/apple/tools.js';
import { getBrowserOpenCommand, parseSavedGoogleToken, waitForOAuthCode } from '../src/auth.js';
import { GoogleClient } from '../src/google/client.js';
import { formatGoogleApiError, GOOGLE_NOT_CONFIGURED_MESSAGE } from '../src/google/errors.js';
import { googleTools } from '../src/google/tools.js';

function httpGet(url: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = get(url, { agent: false }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
      });
      response.on('end', () => resolve({ statusCode: response.statusCode ?? 0, body }));
    });
    request.once('error', reject);
  });
}

function mockGoogleClient(publisher: unknown): GoogleClient {
  const client = new GoogleClient({ clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh' });
  (client as unknown as { publisher: unknown }).publisher = publisher;
  return client;
}

test('Windows browser launch keeps the complete OAuth URL outside cmd.exe', () => {
  const url = 'https://accounts.example/auth?access_type=offline&scope=test';
  const command = getBrowserOpenCommand(url, 'win32');
  assert.equal(command.file, 'rundll32.exe');
  assert.deepEqual(command.args, ['url.dll,FileProtocolHandler', url]);
  assert.equal(command.args.includes('cmd'), false);
});

test('OAuth callback binds to loopback and ignores a callback with the wrong state', async () => {
  let announceListening!: (address: { host: string; port: number }) => void;
  const listening = new Promise<{ host: string; port: number }>(resolve => {
    announceListening = resolve;
  });

  const codePromise = waitForOAuthCode('https://accounts.example/auth', 'expected-state', {
    port: 0,
    timeoutMs: 2_000,
    openBrowser: () => {},
    log: () => {},
    onListening: announceListening,
  });
  const address = await listening;
  assert.equal(address.host, '127.0.0.1');

  const invalid = await httpGet(`http://${address.host}:${address.port}/callback?state=wrong&code=attacker`);
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.body, 'Invalid OAuth state');

  const valid = await httpGet(`http://${address.host}:${address.port}/callback?state=expected-state&code=valid-code`);
  assert.equal(valid.statusCode, 200);
  assert.equal(await codePromise, 'valid-code');
});

test('OAuth callback reports a busy port immediately without launching the browser', async () => {
  const occupied = createServer();
  await new Promise<void>((resolve, reject) => {
    occupied.once('error', reject);
    occupied.listen(0, '127.0.0.1', resolve);
  });
  const address = occupied.address();
  assert.ok(address && typeof address === 'object');
  let browserLaunched = false;

  try {
    await assert.rejects(
      () => waitForOAuthCode('https://accounts.example/auth', 'state', {
        port: address.port,
        timeoutMs: 2_000,
        openBrowser: () => {
          browserLaunched = true;
        },
        log: () => {},
      }),
      /OAuth callback server failed:[\s\S]*EADDRINUSE/,
    );
  } finally {
    await new Promise<void>(resolve => occupied.close(() => resolve()));
  }

  assert.equal(browserLaunched, false);
});

test('apple_submit_for_review cancels a submission when attaching the version fails', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  const calls: Array<{ path: string; options: any }> = [];
  const client = {
    request: async (path: string, options: any) => {
      calls.push({ path, options });
      if (calls.length === 1) return { data: { id: 'submission-attach' } };
      if (calls.length === 2) throw new Error('usesNonExemptEncryption is missing');
      return { data: { id: 'submission-attach' } };
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, { appId: 'app', versionId: 'version', platform: 'IOS' }),
    error => {
      assert.match((error as Error).message, /Review submission ID: submission-attach/);
      assert.match((error as Error).message, /automatically canceled/);
      assert.match((error as Error).message, /ITSAppUsesNonExemptEncryption/);
      return true;
    },
  );
  assert.equal(calls[2].path, '/reviewSubmissions/submission-attach');
  assert.equal(calls[2].options.body.data.attributes.canceled, true);
});

test('apple_submit_for_review does not cancel when the submit response is uncertain', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  const calls: Array<{ path: string; options: any }> = [];
  const client = {
    request: async (path: string, options: any) => {
      calls.push({ path, options });
      if (calls.length === 1) return { data: { id: 'submission-submit' } };
      if (calls.length === 2) return { data: { id: 'item' } };
      throw new Error('submit response lost');
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, { appId: 'app', versionId: 'version', platform: 'IOS' }),
    /Review submission ID: submission-submit[\s\S]*status is uncertain[\s\S]*not automatically canceled[\s\S]*submissionId "submission-submit"/,
  );
  assert.equal(calls.length, 3);
  assert.equal(calls[2].options.body.data.attributes.submitted, true);
});

test('apple_submit_for_review validates every item page and submits an existing draft without changing it', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  const calls: Array<{ path: string; options: any }> = [];
  const client = {
    request: async (path: string, options: any = {}) => {
      calls.push({ path, options });
      if (calls.length === 1) {
        return {
          data: {
            id: 'draft',
            attributes: { platform: 'IOS', state: 'READY_FOR_REVIEW' },
            relationships: { app: { data: { type: 'apps', id: 'app' } } },
          },
        };
      }
      if (calls.length === 2) {
        return {
          data: [
            { relationships: { subscriptionVersion: { data: { id: 'subscription' } } } },
            { relationships: { inAppPurchaseVersion: { data: { id: 'iap' } } } },
          ],
          links: { next: 'https://api.appstoreconnect.apple.com/v1/reviewSubmissions/draft/items?cursor=next' },
        };
      }
      if (calls.length === 3) {
        return {
          data: [
            { relationships: { appEvent: { data: { id: 'event' } } } },
            { relationships: { appStoreVersion: { data: { id: 'version' } } } },
          ],
          links: { next: null },
        };
      }
      return { data: { id: 'draft', attributes: { state: 'WAITING_FOR_REVIEW' } } };
    },
  };

  const result = await tool.handler(client as any, {
    appId: 'app',
    versionId: 'version',
    platform: 'IOS',
    submissionId: 'draft',
  });

  assert.equal(result.data.id, 'draft');
  assert.deepEqual(calls.map(call => call.path), [
    '/reviewSubmissions/draft',
    '/reviewSubmissions/draft/items',
    '/reviewSubmissions/draft/items?cursor=next',
    '/reviewSubmissions/draft',
  ]);
  assert.equal(calls[1].options.params.limit, '200');
  assert.equal(calls[1].options.params.include, 'appStoreVersion');
  assert.deepEqual(calls[2].options, {});
  assert.equal(calls[3].options.method, 'PATCH');
  assert.deepEqual(calls[3].options.body.data.attributes, { submitted: true });
});

test('apple_submit_for_review rejects an existing draft belonging to another app before reading items', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  let calls = 0;
  const client = {
    request: async () => {
      calls += 1;
      return {
        data: {
          attributes: { platform: 'IOS', state: 'READY_FOR_REVIEW' },
          relationships: { app: { data: { id: 'other-app' } } },
        },
      };
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, {
      appId: 'app', versionId: 'version', platform: 'IOS', submissionId: 'draft',
    }),
    /belongs to app "other-app", not requested app "app"/,
  );
  assert.equal(calls, 1);
});

test('apple_submit_for_review rejects an existing draft for another platform without mutation', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  let calls = 0;
  const client = {
    request: async () => {
      calls += 1;
      return {
        data: {
          attributes: { platform: 'MAC_OS', state: 'READY_FOR_REVIEW' },
          relationships: { app: { data: { id: 'app' } } },
        },
      };
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, {
      appId: 'app', versionId: 'version', platform: 'IOS', submissionId: 'draft',
    }),
    /is for platform "MAC_OS", not requested platform "IOS"/,
  );
  assert.equal(calls, 1);
});

test('apple_submit_for_review rejects an existing draft without the requested version after all pages', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  const paths: string[] = [];
  const client = {
    request: async (path: string) => {
      paths.push(path);
      if (paths.length === 1) {
        return {
          data: {
            attributes: { platform: 'IOS', state: 'READY_FOR_REVIEW' },
            relationships: { app: { data: { id: 'app' } } },
          },
        };
      }
      if (paths.length === 2) {
        return { data: [], links: { next: '/reviewSubmissions/draft/items?cursor=next' } };
      }
      return {
        data: [{ relationships: { appStoreVersion: { data: { id: 'other-version' } } } }],
        links: { next: null },
      };
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, {
      appId: 'app', versionId: 'version', platform: 'IOS', submissionId: 'draft',
    }),
    /does not contain App Store version "version"[\s\S]*existing draft was not changed/i,
  );
  assert.deepEqual(paths, [
    '/reviewSubmissions/draft',
    '/reviewSubmissions/draft/items',
    '/reviewSubmissions/draft/items?cursor=next',
  ]);
});

test('apple_submit_for_review rejects an untrusted item pagination URL before sending credentials', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  let calls = 0;
  const client = {
    request: async () => {
      calls += 1;
      if (calls === 1) {
        return {
          data: {
            attributes: { platform: 'IOS', state: 'READY_FOR_REVIEW' },
            relationships: { app: { data: { id: 'app' } } },
          },
        };
      }
      return {
        data: [],
        links: { next: 'https://example.com/v1/reviewSubmissions/draft/items?cursor=stolen' },
      };
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, {
      appId: 'app', versionId: 'version', platform: 'IOS', submissionId: 'draft',
    }),
    /invalid pagination URL/,
  );
  assert.equal(calls, 2);
});

test('apple_submit_for_review rejects a non-ready draft without mutation', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);
  let calls = 0;
  const client = {
    request: async () => {
      calls += 1;
      return {
        data: {
          attributes: { platform: 'IOS', state: 'COMPLETE' },
          relationships: { app: { data: { id: 'app' } } },
        },
      };
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, {
      appId: 'app', versionId: 'version', platform: 'IOS', submissionId: 'draft',
    }),
    /not READY_FOR_REVIEW \(current state: COMPLETE\)/,
  );
  assert.equal(calls, 1);
});

test('apple_submit_for_review treats a matching submitted draft retry as successful without another PATCH', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_submit_for_review');
  assert.ok(tool);

  for (const state of ['WAITING_FOR_REVIEW', 'IN_REVIEW']) {
    const calls: Array<{ path: string; options: any }> = [];
    const submission = {
      data: {
        id: 'submitted',
        attributes: { platform: 'IOS', state },
        relationships: { app: { data: { id: 'app' } } },
      },
    };
    const client = {
      request: async (path: string, options: any = {}) => {
        calls.push({ path, options });
        if (calls.length === 1) return submission;
        return {
          data: [{ relationships: { appStoreVersion: { data: { id: 'version' } } } }],
          links: { next: null },
        };
      },
    };

    const result = await tool.handler(client as any, {
      appId: 'app', versionId: 'version', platform: 'IOS', submissionId: 'submitted',
    });
    assert.equal(result, submission);
    assert.deepEqual(calls.map(call => call.path), [
      '/reviewSubmissions/submitted',
      '/reviewSubmissions/submitted/items',
    ]);
  }
});

test('google_promote_release selects the newest active source release independent of array order', async () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_promote_release');
  assert.ok(tool);
  let updatedRelease: any;
  const client = {
    getTrack: async (_packageName: string, _editId: string, track: string) => track === 'beta'
      ? {
          releases: [
            { status: 'draft', versionCodes: ['999'] },
            { status: 'completed', versionCodes: ['123'] },
            { status: 'completed', versionCodes: ['200'], releaseNotes: [{ language: 'ja-JP', text: '最新です' }] },
          ],
        }
      : { releases: [] },
    updateTrack: async (_packageName: string, _editId: string, _track: string, releases: any[]) => {
      updatedRelease = releases[0];
      return { releases };
    },
  };

  await tool.handler(client as any, {
    packageName: 'com.example.app',
    editId: 'edit',
    fromTrack: 'beta',
    toTrack: 'production',
  });
  assert.deepEqual(updatedRelease.versionCodes, ['200']);
  assert.equal(updatedRelease.status, 'completed');
  assert.deepEqual(updatedRelease.releaseNotes, [{ language: 'ja-JP', text: '最新です' }]);
});

test('google_promote_release refuses to replace a different staged rollout', async () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_promote_release');
  assert.ok(tool);
  let updateCalled = false;
  const client = {
    getTrack: async (_packageName: string, _editId: string, track: string) => track === 'beta'
      ? { releases: [{ status: 'completed', versionCodes: ['200'] }] }
      : { releases: [{ status: 'inProgress', versionCodes: ['100'], userFraction: 0.25 }] },
    updateTrack: async () => {
      updateCalled = true;
    },
  };

  await assert.rejects(
    () => tool.handler(client as any, {
      packageName: 'com.example.app',
      editId: 'edit',
      fromTrack: 'beta',
      toTrack: 'production',
    }),
    /staged rollout in progress[\s\S]*would replace it/,
  );
  assert.equal(updateCalled, false);
});

test('google_create_release defaults to draft, requires version codes, and preserves other releases', async () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_create_release');
  assert.ok(tool);
  assert.equal(tool.schema.safeParse({ packageName: 'app', editId: 'edit', track: 'production' }).success, false);
  assert.equal(tool.schema.safeParse({
    packageName: 'app', editId: 'edit', track: 'production', versionCodes: ['200'], status: 'completed', userFraction: 0.5,
  }).success, false);

  const args = tool.schema.parse({
    packageName: 'app', editId: 'edit', track: 'production', versionCodes: ['200'],
  });
  assert.equal(args.status, 'draft');

  let updated: any[] = [];
  const client = {
    getTrack: async () => ({
      releases: [
        { status: 'completed', versionCodes: ['100'], name: 'stable' },
        { status: 'draft', versionCodes: ['200'], name: 'candidate', releaseNotes: [{ language: 'en-US', text: 'Keep me' }] },
      ],
    }),
    updateTrack: async (_packageName: string, _editId: string, _track: string, releases: any[]) => {
      updated = releases;
      return { releases };
    },
  };

  await tool.handler(client as any, args);
  assert.equal(updated.length, 2);
  assert.equal(updated[0].name, 'stable');
  assert.equal(updated[1].name, 'candidate');
  assert.equal(updated[1].status, 'draft');
  assert.equal(updated[1].releaseNotes[0].text, 'Keep me');
});

test('google_promote_release replaces the previous completed release and keeps the others', async () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_promote_release');
  assert.ok(tool);
  let updated: any[] = [];
  const client = {
    getTrack: async (_packageName: string, _editId: string, track: string) => track === 'beta'
      ? { releases: [{ status: 'completed', versionCodes: ['200'] }] }
      : { releases: [
          { status: 'completed', versionCodes: ['100'], name: 'stable' },
          { status: 'halted', versionCodes: ['150'], userFraction: 0.1 },
          { status: 'draft', versionCodes: ['300'] },
        ] },
    updateTrack: async (_packageName: string, _editId: string, _track: string, releases: any[]) => {
      updated = releases;
      return { releases };
    },
  };

  await tool.handler(client as any, {
    packageName: 'app', editId: 'edit', fromTrack: 'beta', toTrack: 'production',
  });
  assert.deepEqual(updated.map(release => [release.status, release.versionCodes]), [
    ['halted', ['150']], ['draft', ['300']], ['completed', ['200']],
  ]);

  // 段階公開では、対象外の利用者へ配信中の completed を残す。
  await tool.handler(client as any, {
    packageName: 'app', editId: 'edit', fromTrack: 'beta', toTrack: 'production', userFraction: 0.1,
  });
  assert.deepEqual(updated.map(release => [release.status, release.versionCodes]), [
    ['completed', ['100']], ['halted', ['150']], ['draft', ['300']], ['inProgress', ['200']],
  ]);
  assert.equal(tool.schema.safeParse({
    packageName: 'app', editId: 'edit', fromTrack: 'qa-team', toTrack: 'qa-team',
  }).success, false);
});

test('google_create_release completes a staged rollout without keeping two completed releases', async () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_create_release');
  assert.ok(tool);
  let updated: any[] = [];
  const client = {
    getTrack: async () => ({
      releases: [
        { status: 'completed', versionCodes: ['100'] },
        { status: 'inProgress', versionCodes: ['200'], userFraction: 0.5 },
      ],
    }),
    updateTrack: async (_packageName: string, _editId: string, _track: string, releases: any[]) => {
      updated = releases;
      return { releases };
    },
  };

  await tool.handler(client as any, tool.schema.parse({
    packageName: 'app', editId: 'edit', track: 'production', versionCodes: ['200'], status: 'completed',
  }));
  assert.deepEqual(updated, [{ status: 'completed', versionCodes: ['200'] }]);
});

test('release tools accept a staged rollout on testing tracks and form factor tracks', () => {
  const create = googleTools.find(candidate => candidate.name === 'google_create_release')!;
  const promote = googleTools.find(candidate => candidate.name === 'google_promote_release')!;
  for (const track of ['production', 'wear:production', 'beta', 'qa-team']) {
    assert.equal(create.schema.safeParse({
      packageName: 'app', editId: 'edit', track, versionCodes: ['200'], status: 'inProgress', userFraction: 0.5,
    }).success, true, track);
    assert.equal(promote.schema.safeParse({
      packageName: 'app', editId: 'edit', fromTrack: 'internal', toTrack: track, userFraction: 0.5,
    }).success, true, track);
  }
});

test('google_create_one_time_product requires exactly one of buy and rent per purchase option', () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_create_one_time_product');
  assert.ok(tool);
  const accepts = (kind: object) => tool.schema.safeParse({
    packageName: 'app', productId: 'one', regionsVersion: '2022/02',
    listings: [{ languageCode: 'en-US', title: 'One', description: 'One' }],
    purchaseOptions: [{ purchaseOptionId: 'std', regionalConfigs: [{ regionCode: 'US', currency: 'USD', priceMicros: '990000' }], ...kind }],
  }).success;
  const rent = { rentalPeriod: 'P30D' };
  assert.deepEqual([{ buy: {} }, { rent }, {}, { buy: {}, rent }].map(accepts), [true, true, false, false]);
  // 入れ子の知らない項目も、黙って捨てずに拒否する。
  assert.equal(accepts({ buy: { multiQuantity: true } }), false);
});

test('google_update_iap rejects a currency or a price given alone', () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_update_iap');
  assert.ok(tool);
  const accepts = (price: object) => tool.schema.safeParse({ packageName: 'app', sku: 'one', ...price }).success;
  assert.equal(accepts({}), true);
  assert.equal(accepts({ defaultPriceCurrencyCode: 'USD', defaultPriceMicros: '990000' }), true);
  assert.equal(accepts({ defaultPriceCurrencyCode: 'USD' }), false);
  assert.equal(accepts({ defaultPriceMicros: '990000' }), false);
});

test('legacy IAP tools auto-convert missing prices only when setting a default price', async () => {
  const calls: any[] = [];
  const client = mockGoogleClient({
    inappproducts: {
      insert: async (params: any) => {
        calls.push(params);
        return { data: {} };
      },
      patch: async (params: any) => {
        calls.push(params);
        return { data: {} };
      },
    },
  });

  await client.createInAppProduct('app', { sku: 'one', defaultPrice: { currency: 'USD', priceMicros: '990000' } });
  await client.updateInAppProduct('app', 'one', { defaultPrice: { currency: 'USD', priceMicros: '1990000' } });
  await client.updateInAppProduct('app', 'one', { status: 'active' });

  assert.equal(calls[0].autoConvertMissingPrices, true);
  assert.equal(calls[1].autoConvertMissingPrices, true);
  assert.equal(calls[2].autoConvertMissingPrices, false);

  const tool = googleTools.find(candidate => candidate.name === 'google_create_iap');
  assert.ok(tool);
  assert.equal(tool.schema.safeParse({
    packageName: 'app', sku: 'sub', defaultLanguage: 'en-US', defaultTitle: 'Sub', defaultDescription: 'Sub',
    purchaseType: 'subscription', defaultPriceCurrencyCode: 'USD', defaultPriceMicros: '990000',
  }).success, false);
});

test('google_update_iap merges a listing update without dropping other locales or fields', async () => {
  const tool = googleTools.find(candidate => candidate.name === 'google_update_iap');
  assert.ok(tool);
  let updatedProduct: any;
  const client = {
    getInAppProduct: async () => ({
      defaultLanguage: 'ja-JP',
      listings: {
        'ja-JP': { title: '旧タイトル', description: '既存の説明' },
        'en-US': { title: 'Old title', description: 'Existing description' },
      },
    }),
    updateInAppProduct: async (_packageName: string, _sku: string, product: any) => {
      updatedProduct = product;
      return product;
    },
  };

  await tool.handler(client as any, {
    packageName: 'com.example.app',
    sku: 'premium',
    title: '新タイトル',
  });

  assert.deepEqual(updatedProduct.listings, {
    'ja-JP': { title: '新タイトル', description: '既存の説明' },
    'en-US': { title: 'Old title', description: 'Existing description' },
  });
  assert.equal(updatedProduct.defaultLanguage, undefined);
});

test('Apple client applies abort deadlines to API requests and upload operations', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'app-publish-timeout-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const uploadPath = join(directory, 'upload.bin');
  writeFileSync(uploadPath, Buffer.from('upload'));

  const client = new AppleClient({ keyId: 'key', issuerId: 'issuer', p8Path: 'unused' });
  (client as unknown as { getToken: () => string }).getToken = () => 'token';
  const originalFetch = globalThis.fetch;
  const signals: AbortSignal[] = [];
  globalThis.fetch = async (_input, init) => {
    assert.ok(init?.signal instanceof AbortSignal);
    signals.push(init.signal);
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await client.request('/apps');
  await client.uploadOperation({ method: 'PUT', url: 'https://uploads.example/chunk' }, uploadPath);

  assert.equal(signals.length, 2);
  assert.equal(signals.every(signal => !signal.aborted), true);
});

test('offer code tools send per-territory prices as JSON:API references and included resources', async () => {
  // 送信 body は JSON.stringify されるため、キー順を含めた文字列で固定する。
  const prices = [{ territoryId: 'USA', pricePointId: 'pp-1' }, { territoryId: 'JPN', pricePointId: 'pp-2' }];
  const cases = [
    {
      name: 'apple_create_subscription_offer_code',
      args: { subscriptionId: 'sub', name: 'n', customerEligibilities: ['NEW'], offerEligibility: 'STACK_WITH_INTRO_OFFERS', duration: 'ONE_MONTH', offerMode: 'FREE_TRIAL', numberOfPeriods: 1, prices },
      path: '/subscriptionOfferCodes',
      body: {
        data: {
          type: 'subscriptionOfferCodes',
          attributes: { name: 'n', customerEligibilities: ['NEW'], offerEligibility: 'STACK_WITH_INTRO_OFFERS', duration: 'ONE_MONTH', offerMode: 'FREE_TRIAL', numberOfPeriods: 1 },
          relationships: {
            subscription: { data: { type: 'subscriptions', id: 'sub' } },
            prices: { data: [{ type: 'subscriptionOfferCodePrices', id: '${price-0}' }, { type: 'subscriptionOfferCodePrices', id: '${price-1}' }] },
          },
        },
        included: [
          { type: 'subscriptionOfferCodePrices', id: '${price-0}', relationships: { territory: { data: { type: 'territories', id: 'USA' } }, subscriptionPricePoint: { data: { type: 'subscriptionPricePoints', id: 'pp-1' } } } },
          { type: 'subscriptionOfferCodePrices', id: '${price-1}', relationships: { territory: { data: { type: 'territories', id: 'JPN' } }, subscriptionPricePoint: { data: { type: 'subscriptionPricePoints', id: 'pp-2' } } } },
        ],
      },
    },
    {
      name: 'apple_create_iap_offer_code',
      args: { iapId: 'iap', name: 'n', customerEligibilities: ['NON_SPENDER'], prices },
      path: '/inAppPurchaseOfferCodes',
      body: {
        data: {
          type: 'inAppPurchaseOfferCodes',
          attributes: { name: 'n', customerEligibilities: ['NON_SPENDER'] },
          relationships: {
            inAppPurchase: { data: { type: 'inAppPurchases', id: 'iap' } },
            prices: { data: [{ type: 'inAppPurchaseOfferPrices', id: '${price-0}' }, { type: 'inAppPurchaseOfferPrices', id: '${price-1}' }] },
          },
        },
        included: [
          { type: 'inAppPurchaseOfferPrices', id: '${price-0}', relationships: { territory: { data: { type: 'territories', id: 'USA' } }, pricePoint: { data: { type: 'inAppPurchasePricePoints', id: 'pp-1' } } } },
          { type: 'inAppPurchaseOfferPrices', id: '${price-1}', relationships: { territory: { data: { type: 'territories', id: 'JPN' } }, pricePoint: { data: { type: 'inAppPurchasePricePoints', id: 'pp-2' } } } },
        ],
      },
    },
  ];

  for (const expected of cases) {
    const tool = appleTools.find(candidate => candidate.name === expected.name);
    assert.ok(tool);
    const calls: Array<{ path: string; options?: any }> = [];
    await tool.handler({ request: async (path: string, options?: any) => { calls.push({ path, options }); return {}; } } as any, expected.args);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, expected.path);
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(JSON.stringify(calls[0].options.body), JSON.stringify(expected.body));
  }
});

test('apple_update_review_detail creates review details after a 404 relationship lookup', async () => {
  const tool = appleTools.find(candidate => candidate.name === 'apple_update_review_detail');
  assert.ok(tool);
  const calls: Array<{ path: string; options?: any }> = [];
  const client = {
    request: async (path: string, options?: any) => {
      calls.push({ path, options });
      if (calls.length === 1) {
        throw new AppleApiError('not found', 404, 'GET', path, '{}');
      }
      return { data: { id: 'review-detail' } };
    },
  };

  const result = await tool.handler(client as any, { versionId: 'version', contactEmail: 'review@example.com' });
  assert.equal(result.data.id, 'review-detail');
  assert.equal(calls[1].path, '/appStoreReviewDetails');
  assert.equal(calls[1].options.body.data.relationships.appStoreVersion.data.id, 'version');
});

test('apple_upload_screenshot deletes a reservation when upload operations are missing', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'app-publish-screenshot-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const imagePath = join(directory, 'screen.png');
  writeFileSync(imagePath, Buffer.from('screenshot'));
  const tool = appleTools.find(candidate => candidate.name === 'apple_upload_screenshot');
  assert.ok(tool);
  const calls: Array<{ path: string; options?: any }> = [];
  const client = {
    request: async (path: string, options?: any) => {
      calls.push({ path, options });
      if (calls.length === 1) return { data: { id: 'shot-1', attributes: {} } };
      return {};
    },
    uploadOperation: async () => {},
  };

  await assert.rejects(
    () => tool.handler(client as any, { screenshotSetId: 'set', filePath: imagePath, fileName: 'screen.png' }),
    /did not return upload operations[\s\S]*Screenshot ID: shot-1[\s\S]*was deleted/,
  );
  assert.equal(calls[1].path, '/appScreenshots/shot-1');
  assert.equal(calls[1].options.method, 'DELETE');
});

test('apple_upload_screenshot reports the reservation ID when automatic deletion fails', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'app-publish-screenshot-cleanup-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const imagePath = join(directory, 'screen.png');
  writeFileSync(imagePath, Buffer.from('screenshot'));
  const tool = appleTools.find(candidate => candidate.name === 'apple_upload_screenshot');
  assert.ok(tool);
  let calls = 0;
  const client = {
    request: async () => {
      calls += 1;
      if (calls === 1) return { data: { id: 'shot-cleanup', attributes: {} } };
      throw new Error('delete failed');
    },
    uploadOperation: async () => {},
  };

  await assert.rejects(
    () => tool.handler(client as any, { screenshotSetId: 'set', filePath: imagePath, fileName: 'screen.png' }),
    /Screenshot ID: shot-cleanup[\s\S]*Automatic deletion failed: delete failed[\s\S]*apple_delete_screenshot/,
  );
});

test('saved Google OAuth token parsing rejects incomplete or empty credentials', () => {
  assert.equal(parseSavedGoogleToken('{"clientId":"client"}'), null);
  assert.equal(parseSavedGoogleToken('{"clientId":"client","clientSecret":"","refreshToken":"refresh"}'), null);
  assert.equal(parseSavedGoogleToken('not-json'), null);
  assert.deepEqual(
    parseSavedGoogleToken('{"clientId":"client","clientSecret":"secret","refreshToken":"refresh","savedAt":"now"}'),
    { clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh', savedAt: 'now' },
  );
});

test('Google image upload accepts matching PNG data and rejects unsupported or mismatched files', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'app-publish-image-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const pngPath = join(directory, 'valid.png');
  const badPngPath = join(directory, 'bad.png');
  const webpPath = join(directory, 'image.webp');
  writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));
  writeFileSync(badPngPath, Buffer.from('not png'));
  writeFileSync(webpPath, Buffer.from('RIFF....WEBP'));
  let uploads = 0;
  let mimeType: string | undefined;
  const client = mockGoogleClient({
    edits: {
      images: {
        upload: async (params: any) => {
          uploads += 1;
          mimeType = params.media.mimeType;
          return { data: {} };
        },
      },
    },
  });

  await client.uploadImage('app', 'edit', 'en-US', 'phoneScreenshots', pngPath);
  assert.equal(mimeType, 'image/png');
  await assert.rejects(() => client.uploadImage('app', 'edit', 'en-US', 'phoneScreenshots', badPngPath), /does not match/);
  await assert.rejects(() => client.uploadImage('app', 'edit', 'en-US', 'phoneScreenshots', webpPath), /Unsupported image extension/);
  assert.equal(uploads, 1);
});

test('Google catalog list methods merge every API page', async () => {
  const iapTokens: Array<string | undefined> = [];
  const subscriptionTokens: Array<string | undefined> = [];
  const oneTimeTokens: Array<string | undefined> = [];
  const client = mockGoogleClient({
    inappproducts: {
      list: async ({ token }: { token?: string }) => {
        iapTokens.push(token);
        return token
          ? { data: { inappproduct: [{ sku: 'iap-2' }] } }
          : { data: { inappproduct: [{ sku: 'iap-1' }], tokenPagination: { nextPageToken: 'iap-next' } } };
      },
    },
    monetization: {
      subscriptions: {
        list: async ({ pageToken }: { pageToken?: string }) => {
          subscriptionTokens.push(pageToken);
          return pageToken
            ? { data: { subscriptions: [{ productId: 'sub-2' }] } }
            : { data: { subscriptions: [{ productId: 'sub-1' }], nextPageToken: 'sub-next' } };
        },
      },
      onetimeproducts: {
        list: async ({ pageToken }: { pageToken?: string }) => {
          oneTimeTokens.push(pageToken);
          return pageToken
            ? { data: { oneTimeProducts: [{ productId: 'one-2' }] } }
            : { data: { oneTimeProducts: [{ productId: 'one-1' }], nextPageToken: 'one-next' } };
        },
      },
    },
  });

  const iap = await client.listInAppProducts('com.example.app');
  const subscriptions = await client.listSubscriptions('com.example.app');
  const oneTime = await client.listOneTimeProducts('com.example.app');

  assert.deepEqual(iap.map(product => product.sku), ['iap-1', 'iap-2']);
  assert.deepEqual(subscriptions.map(product => product.productId), ['sub-1', 'sub-2']);
  assert.deepEqual(oneTime.oneTimeProducts.map(product => product.productId), ['one-1', 'one-2']);
  assert.equal(oneTime.nextPageToken, null);
  assert.deepEqual(iapTokens, [undefined, 'iap-next']);
  assert.deepEqual(subscriptionTokens, [undefined, 'sub-next']);
  assert.deepEqual(oneTimeTokens, [undefined, 'one-next']);

  // 同じページトークンが再び返った場合は、無限ループせず対象名入りのエラーで止まる。
  const looping = mockGoogleClient({
    inappproducts: { list: async () => ({ data: { inappproduct: [], tokenPagination: { nextPageToken: 'same' } } }) },
    monetization: {
      subscriptions: { list: async () => ({ data: { subscriptions: [], nextPageToken: 'same' } }) },
      onetimeproducts: { list: async () => ({ data: { oneTimeProducts: [], nextPageToken: 'same' } }) },
    },
  });
  await assert.rejects(looping.listInAppProducts('com.example.app'), {
    message: 'Google Play returned a repeated in-app product page token: same',
  });
  await assert.rejects(looping.listSubscriptions('com.example.app'), {
    message: 'Google Play returned a repeated subscription page token: same',
  });
  await assert.rejects(looping.listOneTimeProducts('com.example.app'), {
    message: 'Google Play returned a repeated one-time product page token: same',
  });
});

test('Google listing updates use PATCH so omitted listing fields are preserved by the API', async () => {
  let patchParams: any;
  let updateCalled = false;
  const client = mockGoogleClient({
    edits: {
      listings: {
        patch: async (params: any) => {
          patchParams = params;
          return { data: params.requestBody };
        },
        update: async () => {
          updateCalled = true;
          return { data: {} };
        },
      },
    },
  });

  await client.updateListing('com.example.app', 'edit', 'ja-JP', { title: '新タイトル' });

  assert.deepEqual(patchParams, {
    packageName: 'com.example.app',
    editId: 'edit',
    language: 'ja-JP',
    requestBody: { title: '新タイトル' },
  });
  assert.equal(updateCalled, false);
});

test('one-time product creation rejects existing IDs and only creates after a 404 preflight', async () => {
  let existingPatchCalled = false;
  const existingClient = mockGoogleClient({
    monetization: {
      onetimeproducts: {
        get: async () => ({ data: { productId: 'premium' } }),
        patch: async () => {
          existingPatchCalled = true;
          return { data: {} };
        },
      },
    },
  });

  await assert.rejects(
    () => existingClient.createOneTimeProduct('com.example.app', 'premium', { listings: [] }, '2025/01'),
    /already exists[\s\S]*google_update_one_time_product/,
  );
  assert.equal(existingPatchCalled, false);

  let createParams: any;
  const missingClient = mockGoogleClient({
    monetization: {
      onetimeproducts: {
        get: async () => {
          throw { response: { status: 404 } };
        },
        patch: async (params: any) => {
          createParams = params;
          return { data: params.requestBody };
        },
      },
    },
  });

  await missingClient.createOneTimeProduct('com.example.app', 'premium', { listings: [] }, '2025/01');
  assert.equal(createParams.allowMissing, true);
  assert.equal(createParams.updateMask, '*');
  assert.equal(createParams['regionsVersion.version'], '2025/01');
});

test('Google API errors include response details without serializing credentials', () => {
  const formatted = formatGoogleApiError({
    message: 'Request failed with status code 400',
    response: {
      status: 400,
      data: {
        error: {
          code: 400,
          message: 'Invalid track state',
          status: 'INVALID_ARGUMENT',
          errors: [{ reason: 'invalid', message: 'Invalid track state' }],
        },
      },
      headers: { authorization: 'Bearer secret' },
    },
    config: { headers: { authorization: 'Bearer secret' } },
  });

  assert.match(formatted, /Invalid track state/);
  assert.match(formatted, /INVALID_ARGUMENT/);
  assert.doesNotMatch(formatted, /Bearer secret/);
  assert.match(GOOGLE_NOT_CONFIGURED_MESSAGE, /GOOGLE_SERVICE_ACCOUNT_PATH/);
  assert.match(GOOGLE_NOT_CONFIGURED_MESSAGE, /GOOGLE_REFRESH_TOKEN/);
  assert.match(GOOGLE_NOT_CONFIGURED_MESSAGE, /auth google/);
});
