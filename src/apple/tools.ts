import { z } from 'zod';
import { createHash } from 'crypto';
import fs from 'fs';
import { AppleApiError, AppleClient } from './client.js';
import type { ToolDef as PlatformToolDef } from '../tool-def.js';

// Apple のツール定義（形は Google と共通。handler は AppleClient を受け取る）
type ToolDef = PlatformToolDef<AppleClient>;

const V2_BASE = 'https://api.appstoreconnect.apple.com/v2';

/** Input fields shared by every Apple list tool. `max` is the page size limit of the endpoint. */
function pageFields(max = 200) {
  return {
    limit: z.number().int().min(1).max(max).optional().describe(`Max results per page (1-${max})`),
    cursor: z.string().min(1).optional().describe(
      'Next page: pass links.next (or its cursor value) from the previous response, and repeat the same filters, sort and limit',
    ),
  };
}

/**
 * Adds limit / cursor to the query. links.next is accepted as a whole, but only its cursor
 * is used: the URL itself is never requested, so the token cannot be sent to another host.
 */
function pageParams(
  args: { limit?: number; cursor?: string },
  params: Record<string, string> = {},
): Record<string, string> {
  if (args.limit) params['limit'] = String(args.limit);
  if (args.cursor) {
    const cursor = /^https?:\/\//i.test(args.cursor)
      ? new URL(args.cursor).searchParams.get('cursor')
      : args.cursor;
    if (!cursor) throw new Error('The cursor URL has no "cursor" parameter; pass links.next from the previous response');
    params['cursor'] = cursor;
  }
  return params;
}

// ═══════════════════════════════════════════
// 1. App Management
// ═══════════════════════════════════════════

const listApps: ToolDef = {
  name: 'apple_list_apps',
  description: 'List all apps in App Store Connect',
  schema: z.object({
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    pageParams(args, params);
    return client.request('/apps', { params });
  },
};

const getApp: ToolDef = {
  name: 'apple_get_app',
  description: 'Get detailed info about an app including latest version state',
  schema: z.object({
    appId: z.string().describe('App ID'),
  }),
  handler: async (client, args) => {
    return client.request(`/apps/${args.appId}`, {
      params: { 'include': 'appStoreVersions,appInfos' },
    });
  },
};

const getAppInfo: ToolDef = {
  name: 'apple_get_app_info',
  description: 'Get app info: AppInfo IDs with their categories and age rating declaration',
  schema: z.object({
    appId: z.string().describe('App ID'),
  }),
  handler: async (client, args) => {
    // Without include Apple returns only links for these relationships, not their data.
    return client.request(`/apps/${args.appId}/appInfos`, {
      params: {
        include: 'ageRatingDeclaration,primaryCategory,primarySubcategoryOne,primarySubcategoryTwo,secondaryCategory,secondarySubcategoryOne,secondarySubcategoryTwo',
      },
    });
  },
};

const updateAppInfoCategory: ToolDef = {
  name: 'apple_update_category',
  description: 'Update app primary/secondary category',
  schema: z.object({
    appInfoId: z.string().describe('AppInfo ID'),
    primaryCategoryId: z.string().optional().describe('Primary category ID (e.g. SOCIAL_NETWORKING)'),
    secondaryCategoryId: z.string().optional().describe('Secondary category ID'),
  }),
  handler: async (client, args) => {
    const relationships: any = {};
    if (args.primaryCategoryId) {
      relationships.primaryCategory = {
        data: { type: 'appCategories', id: args.primaryCategoryId },
      };
    }
    if (args.secondaryCategoryId) {
      relationships.secondaryCategory = {
        data: { type: 'appCategories', id: args.secondaryCategoryId },
      };
    }
    return client.request(`/appInfos/${args.appInfoId}`, {
      method: 'PATCH',
      body: { data: { type: 'appInfos', id: args.appInfoId, relationships } },
    });
  },
};

// ═══════════════════════════════════════════
// 2. Bundle IDs
// ═══════════════════════════════════════════

const listBundleIds: ToolDef = {
  name: 'apple_list_bundle_ids',
  description: 'List registered bundle IDs',
  schema: z.object({
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    pageParams(args, params);
    return client.request('/bundleIds', { params });
  },
};

const createBundleId: ToolDef = {
  name: 'apple_create_bundle_id',
  description: 'Register a new bundle ID',
  schema: z.object({
    identifier: z.string().describe('Bundle ID (e.g. com.example.app)'),
    name: z.string().describe('Display name'),
    platform: z.enum(['IOS', 'MAC_OS', 'UNIVERSAL']),
  }),
  handler: async (client, args) => {
    return client.request('/bundleIds', {
      method: 'POST',
      body: {
        data: {
          type: 'bundleIds',
          attributes: {
            identifier: args.identifier,
            name: args.name,
            platform: args.platform,
          },
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 3. Versions & Localizations
// ═══════════════════════════════════════════

const listVersions: ToolDef = {
  name: 'apple_list_versions',
  description: 'List all App Store versions for an app, with the build attached to each version (relationships.build, resolved in included)',
  schema: z.object({
    appId: z.string().describe('App ID'),
    platform: z.enum(['IOS', 'MAC_OS', 'TV_OS', 'VISION_OS']).optional(),
    state: z.string().optional().describe('Filter by state (e.g. PREPARE_FOR_SUBMISSION, READY_FOR_SALE)'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    if (args.platform) params['filter[platform]'] = args.platform;
    if (args.state) params['filter[appStoreState]'] = args.state;
    params['include'] = 'build';
    params['fields[builds]'] = 'version,processingState';
    return client.request(`/apps/${args.appId}/appStoreVersions`, { params: pageParams(args, params) });
  },
};

const createVersion: ToolDef = {
  name: 'apple_create_version',
  description: 'Create a new App Store version for submission',
  schema: z.object({
    appId: z.string().describe('App ID'),
    versionString: z.string().describe('Version (e.g. 1.0.0)'),
    platform: z.enum(['IOS', 'MAC_OS', 'TV_OS', 'VISION_OS']).default('IOS'),
    releaseType: z.enum(['MANUAL', 'AFTER_APPROVAL', 'SCHEDULED']).optional(),
    earliestReleaseDate: z.string().optional().describe('ISO 8601 date for scheduled release'),
    copyright: z.string().optional(),
  }),
  handler: async (client, args) => {
    const attributes: any = {
      versionString: args.versionString,
      platform: args.platform,
    };
    if (args.releaseType) attributes.releaseType = args.releaseType;
    if (args.earliestReleaseDate) attributes.earliestReleaseDate = args.earliestReleaseDate;
    if (args.copyright) attributes.copyright = args.copyright;

    return client.request('/appStoreVersions', {
      method: 'POST',
      body: {
        data: {
          type: 'appStoreVersions',
          attributes,
          relationships: {
            app: { data: { type: 'apps', id: args.appId } },
          },
        },
      },
    });
  },
};

const listVersionLocalizations: ToolDef = {
  name: 'apple_list_version_localizations',
  description: 'List all localizations for a version',
  schema: z.object({
    versionId: z.string().describe('App Store Version ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/appStoreVersions/${args.versionId}/appStoreVersionLocalizations`, { params: pageParams(args) });
  },
};

const createVersionLocalization: ToolDef = {
  name: 'apple_create_version_localization',
  description: 'Create a new localization for a version',
  schema: z.object({
    versionId: z.string().describe('App Store Version ID'),
    locale: z.string().describe('Locale code (e.g. ko, en-US, ja)'),
    description: z.string().optional(),
    keywords: z.string().optional().describe('Comma-separated keywords'),
    whatsNew: z.string().optional(),
    promotionalText: z.string().optional(),
    marketingUrl: z.string().optional(),
    supportUrl: z.string().optional(),
  }),
  handler: async (client, args) => {
    const attributes: any = { locale: args.locale };
    if (args.description) attributes.description = args.description;
    if (args.keywords) attributes.keywords = args.keywords;
    if (args.whatsNew) attributes.whatsNew = args.whatsNew;
    if (args.promotionalText) attributes.promotionalText = args.promotionalText;
    if (args.marketingUrl) attributes.marketingUrl = args.marketingUrl;
    if (args.supportUrl) attributes.supportUrl = args.supportUrl;

    return client.request('/appStoreVersionLocalizations', {
      method: 'POST',
      body: {
        data: {
          type: 'appStoreVersionLocalizations',
          attributes,
          relationships: {
            appStoreVersion: {
              data: { type: 'appStoreVersions', id: args.versionId },
            },
          },
        },
      },
    });
  },
};

const updateVersionLocalization: ToolDef = {
  name: 'apple_update_version_localization',
  description: 'Update localization fields (description, keywords, whatsNew, etc)',
  schema: z.object({
    localizationId: z.string().describe('Localization ID'),
    description: z.string().optional(),
    keywords: z.string().optional().describe('Comma-separated keywords'),
    whatsNew: z.string().optional(),
    promotionalText: z.string().optional(),
    marketingUrl: z.string().optional(),
    supportUrl: z.string().optional(),
  }),
  handler: async (client, args) => {
    const attributes: any = {};
    if (args.description !== undefined) attributes.description = args.description;
    if (args.keywords !== undefined) attributes.keywords = args.keywords;
    if (args.whatsNew !== undefined) attributes.whatsNew = args.whatsNew;
    if (args.promotionalText !== undefined) attributes.promotionalText = args.promotionalText;
    if (args.marketingUrl !== undefined) attributes.marketingUrl = args.marketingUrl;
    if (args.supportUrl !== undefined) attributes.supportUrl = args.supportUrl;

    return client.request(`/appStoreVersionLocalizations/${args.localizationId}`, {
      method: 'PATCH',
      body: {
        data: {
          type: 'appStoreVersionLocalizations',
          id: args.localizationId,
          attributes,
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 4. Screenshots
// ═══════════════════════════════════════════

const listScreenshotSets: ToolDef = {
  name: 'apple_list_screenshot_sets',
  description: 'List screenshot sets for a localization',
  schema: z.object({
    localizationId: z.string().describe('Version Localization ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(
      `/appStoreVersionLocalizations/${args.localizationId}/appScreenshotSets`,
      { params: pageParams(args, { include: 'appScreenshots' }) },
    );
  },
};

const createScreenshotSet: ToolDef = {
  name: 'apple_create_screenshot_set',
  description: 'Create a screenshot set for a specific display type',
  schema: z.object({
    localizationId: z.string().describe('Version Localization ID'),
    displayType: z.string().describe('Display type (e.g. APP_IPHONE_67, APP_IPHONE_65, APP_IPAD_PRO_129, APP_IPAD_PRO_3GEN_129)'),
  }),
  handler: async (client, args) => {
    return client.request('/appScreenshotSets', {
      method: 'POST',
      body: {
        data: {
          type: 'appScreenshotSets',
          attributes: { screenshotDisplayType: args.displayType },
          relationships: {
            appStoreVersionLocalization: {
              data: { type: 'appStoreVersionLocalizations', id: args.localizationId },
            },
          },
        },
      },
    });
  },
};

const uploadScreenshot: ToolDef = {
  name: 'apple_upload_screenshot',
  description: 'Upload a screenshot (reserves slot, then uploads binary)',
  schema: z.object({
    screenshotSetId: z.string().describe('Screenshot Set ID'),
    filePath: z.string().describe('Local path to the screenshot image'),
    fileName: z.string().describe('File name (e.g. screen1.png)'),
    fileSize: z.number().optional().describe('File size in bytes (defaults to the actual size of filePath)'),
  }),
  handler: async (client, args) => {
    // Read the asset once: its byte length seeds the reservation and its MD5 is
    // required to commit (App Store Connect never fills sourceFileChecksum for us).
    const fileBytes = fs.readFileSync(args.filePath);
    const sourceFileChecksum = createHash('md5').update(fileBytes).digest('hex');

    if (args.fileSize !== undefined && args.fileSize !== fileBytes.length) {
      throw new Error(
        `fileSize ${args.fileSize} does not match ${args.filePath} (${fileBytes.length} bytes). ` +
          'Omit fileSize to use the actual file length.',
      );
    }

    // Step 1: Reserve screenshot
    const reservation = await client.request('/appScreenshots', {
      method: 'POST',
      body: {
        data: {
          type: 'appScreenshots',
          attributes: {
            fileName: args.fileName,
            fileSize: fileBytes.length,
          },
          relationships: {
            appScreenshotSet: {
              data: { type: 'appScreenshotSets', id: args.screenshotSetId },
            },
          },
        },
      },
    });

    const screenshot = reservation.data;
    const screenshotId = screenshot?.id;
    if (!screenshotId) throw new Error('Apple did not return an ID for the screenshot reservation');

    try {
      // Step 2: Upload binary to each upload operation URL.
      // Apple returns pre-signed operations with their own requestHeaders —
      // honor them exactly; don't inject a Bearer token or Content-Type.
      const operations = screenshot.attributes?.uploadOperations;
      if (!Array.isArray(operations) || operations.length === 0) {
        throw new Error('Apple did not return upload operations for the screenshot reservation');
      }

      for (const op of operations) {
        await client.uploadOperation(op, fileBytes);
      }

      // Step 3: Commit
      await client.request(`/appScreenshots/${screenshotId}`, {
        method: 'PATCH',
        body: {
          data: {
            type: 'appScreenshots',
            id: screenshotId,
            attributes: {
              uploaded: true,
              sourceFileChecksum,
            },
          },
        },
      });
    } catch (err: unknown) {
      let cleanupMessage = `Screenshot reservation ${screenshotId} was deleted.`;
      try {
        await client.request(`/appScreenshots/${screenshotId}`, { method: 'DELETE' });
      } catch (cleanupError: unknown) {
        cleanupMessage =
          `Automatic deletion failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}. ` +
          `Retry apple_delete_screenshot with screenshotId "${screenshotId}".`;
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`${message}\n\nScreenshot ID: ${screenshotId}. ${cleanupMessage}`, { cause: err });
    }

    return { success: true, screenshotId };
  },
};

const deleteScreenshot: ToolDef = {
  name: 'apple_delete_screenshot',
  description: 'Delete a screenshot',
  schema: z.object({
    screenshotId: z.string().describe('Screenshot ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/appScreenshots/${args.screenshotId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 5. Builds
// ═══════════════════════════════════════════

const listBuilds: ToolDef = {
  name: 'apple_list_builds',
  description: 'List builds uploaded to App Store Connect, newest first. attributes.version is the build number; the app version (e.g. 1.2.0) and platform are in the included preReleaseVersions resource',
  schema: z.object({
    appId: z.string().describe('App ID'),
    ...pageFields(),
    preReleaseVersion: z.string().optional().describe('Filter by version string'),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {
      'filter[app]': args.appId,
      'sort': '-uploadedDate',
      include: 'preReleaseVersion',
      'fields[preReleaseVersions]': 'version,platform',
      // Every attribute except iconAssetToken, which is long and useless as input.
      'fields[builds]': 'version,uploadedDate,expirationDate,expired,minOsVersion,lsMinimumSystemVersion,computedMinMacOsVersion,computedMinVisionOsVersion,processingState,buildAudienceType,usesNonExemptEncryption,preReleaseVersion',
    };
    pageParams(args, params);
    if (args.preReleaseVersion) params['filter[preReleaseVersion.version]'] = args.preReleaseVersion;
    return client.request('/builds', { params });
  },
};

const assignBuild: ToolDef = {
  name: 'apple_assign_build',
  description: 'Assign a build to an App Store version',
  schema: z.object({
    versionId: z.string().describe('App Store Version ID'),
    buildId: z.string().describe('Build ID'),
  }),
  handler: async (client, args) => {
    return client.request(`/appStoreVersions/${args.versionId}/relationships/build`, {
      method: 'PATCH',
      body: {
        data: { type: 'builds', id: args.buildId },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 6. Age Rating & Review Info
// ═══════════════════════════════════════════

const getAgeRating: ToolDef = {
  name: 'apple_get_age_rating',
  description: 'Get age rating declaration for an app info. A frequency or true/false question that Apple added later is null until it is answered, and Apple can reject the submission for it (e.g. socialMedia). kidsAgeBand, the rating overrides, the GRAC number and the info URL are optional and may stay null',
  schema: z.object({
    appInfoId: z.string().describe('AppInfo ID'),
  }),
  handler: async (client, args) => {
    return client.request(`/appInfos/${args.appInfoId}/ageRatingDeclaration`);
  },
};

const ageRatingFrequency = z.enum(['NONE', 'INFREQUENT_OR_MILD', 'FREQUENT_OR_INTENSE', 'INFREQUENT', 'FREQUENT']).optional();

const updateAgeRating: ToolDef = {
  name: 'apple_update_age_rating',
  description: 'Update age rating declaration. Only the given attributes change. These are declarations to Apple: answer from what the app does, not by guessing',
  schema: z.object({
    ageRatingId: z.string().describe('Age Rating Declaration ID'),
    alcoholTobaccoOrDrugUseOrReferences: ageRatingFrequency,
    contests: ageRatingFrequency,
    gamblingSimulated: ageRatingFrequency,
    gunsOrOtherWeapons: ageRatingFrequency,
    medicalOrTreatmentInformation: ageRatingFrequency,
    profanityOrCrudeHumor: ageRatingFrequency,
    sexualContentGraphicAndNudity: ageRatingFrequency,
    sexualContentOrNudity: ageRatingFrequency,
    horrorOrFearThemes: ageRatingFrequency,
    matureOrSuggestiveThemes: ageRatingFrequency,
    violenceCartoonOrFantasy: ageRatingFrequency,
    violenceRealistic: ageRatingFrequency,
    violenceRealisticProlongedGraphicOrSadistic: ageRatingFrequency,
    advertising: z.boolean().optional(),
    ageAssurance: z.boolean().optional(),
    datingAndRelationships: z.boolean().optional(),
    gambling: z.boolean().optional().describe('Real-money gambling (contests are declared separately in contests)'),
    healthOrWellnessTopics: z.boolean().optional(),
    lootBox: z.boolean().optional(),
    messagingAndChat: z.boolean().optional(),
    parentalControls: z.boolean().optional(),
    sharedLocation: z.boolean().optional(),
    socialMedia: z.boolean().optional(),
    socialMediaAgeRestricted: z.boolean().optional(),
    unrestrictedWebAccess: z.boolean().optional(),
    userGeneratedContent: z.boolean().optional(),
    kidsAgeBand: z.enum(['FIVE_AND_UNDER', 'SIX_TO_EIGHT', 'NINE_TO_ELEVEN']).nullable().optional().describe('Kids category age band (null to clear)'),
    ageRatingOverrideV2: z.enum(['NONE', 'NINE_PLUS', 'THIRTEEN_PLUS', 'SIXTEEN_PLUS', 'EIGHTEEN_PLUS', 'UNRATED']).nullable().optional().describe('Higher age rating to apply instead of the calculated one'),
    koreaAgeRatingOverride: z.enum(['NONE', 'ALL', 'TWELVE_PLUS', 'FIFTEEN_PLUS', 'NINETEEN_PLUS']).nullable().optional(),
    gracRatingClassificationNumber: z.string().nullable().optional().describe('GRAC rating classification number (Korea)'),
    developerAgeRatingInfoUrl: z.string().nullable().optional(),
  }),
  handler: async (client, args) => {
    const { ageRatingId, ...attributes } = args;
    return client.request(`/ageRatingDeclarations/${ageRatingId}`, {
      method: 'PATCH',
      body: {
        data: {
          type: 'ageRatingDeclarations',
          id: ageRatingId,
          attributes,
        },
      },
    });
  },
};

const getReviewDetail: ToolDef = {
  name: 'apple_get_review_detail',
  description: 'Get the App Review information (contact info, notes, demo account) of an App Store version. The demo account password is never returned; it is shown as "<redacted>" when set. Returns exists=false when no review detail has been created yet.',
  schema: z.object({
    versionId: z.string().describe('App Store Version ID'),
  }),
  handler: async (client, args) => {
    try {
      return await client.request(`/appStoreVersions/${args.versionId}/appStoreReviewDetail`);
    } catch (err: unknown) {
      if (!(err instanceof AppleApiError) || err.status !== 404) throw err;
      return {
        exists: false,
        versionId: args.versionId,
        message: 'No App Review detail has been created for this version yet. Use apple_update_review_detail to create it.',
      };
    }
  },
};

const updateReviewDetail: ToolDef = {
  name: 'apple_update_review_detail',
  description: 'Update app review info (contact info, notes, demo account for reviewer)',
  schema: z.object({
    versionId: z.string().describe('App Store Version ID'),
    contactEmail: z.string().optional(),
    contactPhone: z.string().optional(),
    contactFirstName: z.string().optional(),
    contactLastName: z.string().optional(),
    demoAccountName: z.string().optional(),
    demoAccountPassword: z.string().optional(),
    demoAccountRequired: z.boolean().optional(),
    notes: z.string().optional().describe('Notes for the reviewer'),
  }),
  handler: async (client, args) => {
    let existing: any = null;
    try {
      existing = await client.request(`/appStoreVersions/${args.versionId}/appStoreReviewDetail`);
    } catch (err: unknown) {
      if (!(err instanceof AppleApiError) || err.status !== 404) throw err;
    }

    const reviewDetailId = existing?.data?.id;
    const { versionId, ...attributes } = args;

    if (reviewDetailId) {
      return client.request(`/appStoreReviewDetails/${reviewDetailId}`, {
        method: 'PATCH',
        body: {
          data: {
            type: 'appStoreReviewDetails',
            id: reviewDetailId,
            attributes,
          },
        },
      });
    }

    // Create new
    return client.request('/appStoreReviewDetails', {
      method: 'POST',
      body: {
        data: {
          type: 'appStoreReviewDetails',
          attributes,
          relationships: {
            appStoreVersion: {
              data: { type: 'appStoreVersions', id: versionId },
            },
          },
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 7. Submission
// ═══════════════════════════════════════════

const listReviewSubmissions: ToolDef = {
  name: 'apple_list_review_submissions',
  description: 'List App Review submissions of an app, optionally filtered by state (e.g. READY_FOR_REVIEW for an unfinished draft, WAITING_FOR_REVIEW, IN_REVIEW, UNRESOLVED_ISSUES, COMPLETE), with the items and the App Store version each one contains. A draft whose relationships.items.data is empty contains nothing to submit. Use it before apple_submit_for_review to find an existing submissionId. For further pages, pass links.next as cursor.',
  schema: z.object({
    appId: z.string().describe('App ID'),
    states: z.array(z.string()).optional().describe('Filter by submission states'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {
      'filter[app]': args.appId,
      include: 'items,appStoreVersionForReview',
      'fields[appStoreVersions]': 'versionString,platform,appVersionState',
      'limit[items]': '50',
    };
    if (args.states?.length) params['filter[state]'] = args.states.join(',');
    pageParams(args, params);
    return client.request('/reviewSubmissions', { params });
  },
};

/** Appends a retry hint when Apple rejects a submission for a missing export-compliance answer. */
function exportComplianceHintFor(message: string): string {
  return message.includes('usesNonExemptEncryption')
    ? '\n\nHint: the build is missing its export-compliance answer. Set it in App Store Connect or set ' +
      "ITSAppUsesNonExemptEncryption in the app's Info.plist, then retry apple_submit_for_review."
    : '';
}

/** Cancels a review submission by setting attributes.canceled=true. */
function cancelReviewSubmission(client: AppleClient, submissionId: string): Promise<any> {
  return client.request(`/reviewSubmissions/${submissionId}`, {
    method: 'PATCH',
    body: {
      data: {
        type: 'reviewSubmissions',
        id: submissionId,
        attributes: { canceled: true },
      },
    },
  });
}

const submitForReview: ToolDef = {
  name: 'apple_submit_for_review',
  description:
    'Submit an App Store version for review. By default, creates a review submission and attaches the version. Pass submissionId to submit an existing READY_FOR_REVIEW draft without changing it; all items already in that draft are submitted together. A matching submission already WAITING_FOR_REVIEW or IN_REVIEW is returned without resubmitting.',
  schema: z.object({
    appId: z.string().describe('App ID'),
    versionId: z.string().describe('App Store Version ID to submit'),
    platform: z.enum(['IOS', 'MAC_OS', 'TV_OS', 'VISION_OS']).default('IOS').describe('Platform of the version being submitted'),
    submissionId: z.string().trim().min(1).optional().describe('Existing Review Submission ID. A READY_FOR_REVIEW draft must already contain versionId; matching WAITING_FOR_REVIEW or IN_REVIEW submissions are treated as successful retries.'),
  }),
  handler: async (client, args) => {
    const submit = async (submissionId: string) => {
      try {
        return await client.request(`/reviewSubmissions/${submissionId}`, {
          method: 'PATCH',
          body: {
            data: {
              type: 'reviewSubmissions',
              id: submissionId,
              attributes: { submitted: true },
            },
          },
        });
      } catch (err: any) {
        const message = err?.message ?? String(err);
        const exportComplianceHint = exportComplianceHintFor(message);
        throw new Error(
          `${message}${exportComplianceHint}\n\nReview submission ID: ${submissionId}. The submission status is uncertain, so it was not automatically canceled. ` +
          `Inspect its current state in App Store Connect. If it is still READY_FOR_REVIEW, retry apple_submit_for_review with submissionId "${submissionId}".`,
          { cause: err },
        );
      }
    };

    if (args.submissionId) {
      const submissionId = args.submissionId;
      const submission = await client.request(`/reviewSubmissions/${submissionId}`, {
        params: { 'fields[reviewSubmissions]': 'platform,state,app', include: 'app' },
      });
      const submissionAppId = submission.data?.relationships?.app?.data?.id;
      const submissionPlatform = submission.data?.attributes?.platform;
      const submissionState = submission.data?.attributes?.state;

      if (submissionAppId !== args.appId) {
        throw new Error(
          `Review submission "${submissionId}" belongs to app "${submissionAppId ?? 'unknown'}", not requested app "${args.appId}".`,
        );
      }
      if (submissionPlatform !== args.platform) {
        throw new Error(
          `Review submission "${submissionId}" is for platform "${submissionPlatform ?? 'unknown'}", not requested platform "${args.platform}".`,
        );
      }
      const alreadySubmitted = submissionState === 'WAITING_FOR_REVIEW' || submissionState === 'IN_REVIEW';
      if (submissionState !== 'READY_FOR_REVIEW' && !alreadySubmitted) {
        throw new Error(
          `Review submission "${submissionId}" is not READY_FOR_REVIEW (current state: ${submissionState ?? 'unknown'}). ` +
          'It may already have been submitted; inspect its current state in App Store Connect before retrying.',
        );
      }

      let itemsPath: string | undefined = `/reviewSubmissions/${submissionId}/items`;
      let itemsParams: Record<string, string> | undefined = {
        'fields[reviewSubmissionItems]': 'appStoreVersion',
        include: 'appStoreVersion',
        limit: '200',
      };
      const visitedPages = new Set<string>();
      let containsVersion = false;

      while (itemsPath) {
        if (visitedPages.has(itemsPath)) {
          throw new Error(`Apple returned a pagination cycle while reading review submission "${submissionId}".`);
        }
        visitedPages.add(itemsPath);

        const items: any = await client.request(itemsPath, itemsParams ? { params: itemsParams } : {});
        containsVersion ||= (items.data ?? []).some(
          (item: any) => item.relationships?.appStoreVersion?.data?.id === args.versionId,
        );
        const next = items.links?.next;
        if (!containsVersion && next) {
          if (typeof next !== 'string') {
            throw new Error(`Apple returned an invalid pagination URL while reading review submission "${submissionId}".`);
          }
          const normalizedNext = next.startsWith('/v1/')
            ? `https://api.appstoreconnect.apple.com${next}`
            : next.startsWith('/')
              ? `https://api.appstoreconnect.apple.com/v1${next}`
              : next;
          const nextUrl = new URL(normalizedNext, 'https://api.appstoreconnect.apple.com/v1/');
          const expectedPath = `/v1/reviewSubmissions/${encodeURIComponent(submissionId)}/items`;
          if (nextUrl.origin !== 'https://api.appstoreconnect.apple.com' || nextUrl.pathname !== expectedPath) {
            throw new Error(`Apple returned an invalid pagination URL while reading review submission "${submissionId}".`);
          }
          itemsPath = `${nextUrl.pathname.slice('/v1'.length)}${nextUrl.search}`;
        } else {
          itemsPath = undefined;
        }
        itemsParams = undefined;
      }

      if (!containsVersion) {
        throw new Error(
          `Review submission "${submissionId}" does not contain App Store version "${args.versionId}". ` +
          'The existing draft was not changed.',
        );
      }

      if (alreadySubmitted) return submission;
      return submit(submissionId);
    }

    // Create a new review submission for the app.
    const submission = await client.request('/reviewSubmissions', {
      method: 'POST',
      body: {
        data: {
          type: 'reviewSubmissions',
          attributes: { platform: args.platform },
          relationships: {
            app: { data: { type: 'apps', id: args.appId } },
          },
        },
      },
    });
    const submissionId = submission.data.id;

    // If attachment fails, clean up only the incomplete submission created here.
    try {
      await client.request('/reviewSubmissionItems', {
        method: 'POST',
        body: {
          data: {
            type: 'reviewSubmissionItems',
            relationships: {
              reviewSubmission: { data: { type: 'reviewSubmissions', id: submissionId } },
              appStoreVersion: { data: { type: 'appStoreVersions', id: args.versionId } },
            },
          },
        },
      });
    } catch (err: any) {
      const message = err?.message ?? String(err);
      let cleanupResult = 'The incomplete review submission was automatically canceled.';

      try {
        await cancelReviewSubmission(client, submissionId);
      } catch (cleanupError: any) {
        cleanupResult =
          `Automatic cancellation failed: ${cleanupError?.message ?? String(cleanupError)}. ` +
          `Retry apple_cancel_submission with submissionId "${submissionId}".`;
      }

      const exportComplianceHint = exportComplianceHintFor(message);

      throw new Error(
        `${message}${exportComplianceHint}\n\nReview submission ID: ${submissionId}. ${cleanupResult}`,
        { cause: err },
      );
    }

    return submit(submissionId);
  },
};

const cancelSubmission: ToolDef = {
  name: 'apple_cancel_submission',
  description:
    'Cancel an in-review submission (if still possible). Operates on the reviewSubmissions resource created by apple_submit_for_review — sets attributes.canceled=true via PATCH. The legacy appStoreVersionSubmissions DELETE endpoint only applied to submissions created through the retired create-submission flow and does not accept reviewSubmissions IDs.',
  schema: z.object({
    submissionId: z.string().describe('Review Submission ID (the ID returned by apple_submit_for_review)'),
  }),
  handler: async (client, args) => {
    return cancelReviewSubmission(client, args.submissionId);
  },
};

const releaseVersion: ToolDef = {
  name: 'apple_release_version',
  description:
    'Release an approved App Store version to the public. Use it for a version with releaseType MANUAL once apple_list_versions shows appVersionState PENDING_DEVELOPER_RELEASE. This publishes the version on the App Store and cannot be undone, so confirm with the user first.',
  schema: z.object({
    versionId: z.string().describe('App Store Version ID'),
  }),
  handler: async (client, args) => {
    return client.request('/appStoreVersionReleaseRequests', {
      method: 'POST',
      body: {
        data: {
          type: 'appStoreVersionReleaseRequests',
          relationships: {
            appStoreVersion: { data: { type: 'appStoreVersions', id: args.versionId } },
          },
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 8. Pricing & Availability
// ═══════════════════════════════════════════

/** Resolves a to-one relationship of a resource against the `included` part of its response. */
function includedResource(response: any, resource: any, relationship: string): any {
  const ref = resource?.relationships?.[relationship]?.data;
  if (!ref) return undefined;
  return response.included?.find((item: any) => item.type === ref.type && item.id === ref.id) ?? ref;
}

/** Flattens a page of appPrices into rows; `total` above the row count means the page is not complete. */
function priceRows(response: any) {
  const prices = (response?.data ?? []).map((price: any) => {
    const territory = includedResource(response, price, 'territory');
    const pricePoint = includedResource(response, price, 'appPricePoint');
    return {
      territory: territory?.id,
      currency: territory?.attributes?.currency,
      customerPrice: pricePoint?.attributes?.customerPrice,
      proceeds: pricePoint?.attributes?.proceeds,
      startDate: price.attributes?.startDate ?? null,
      endDate: price.attributes?.endDate ?? null,
      pricePointId: pricePoint?.id,
    };
  });
  return { total: response?.meta?.paging?.total ?? prices.length, hasMore: Boolean(response?.links?.next), prices };
}

const getAppPricing: ToolDef = {
  name: 'apple_get_pricing',
  description:
    'Get the app price schedule: base territory plus manual and automatic prices per territory with currency, customer price and proceeds. Past and scheduled prices are included; the current one has startDate/endDate around today (null = open). hasMore=true means a list was cut at 200 rows: narrow it with territoryFilter.',
  schema: z.object({
    appId: z.string().describe('App ID'),
    territoryFilter: z.string().optional().describe('Filter by territory ID, e.g. USA (comma-separated for several)'),
  }),
  handler: async (client, args) => {
    const schedule = await client.request(`/apps/${args.appId}/appPriceSchedule`, {
      params: { include: 'baseTerritory' },
    });
    const scheduleId = schedule?.data?.id;
    if (!scheduleId) throw new Error(`Apple returned no price schedule for app ${args.appId}`);
    // The schedule itself can include prices but not their amount or territory.
    const params: Record<string, string> = { include: 'appPricePoint,territory', limit: '200' };
    if (args.territoryFilter) params['filter[territory]'] = args.territoryFilter;
    const [manual, automatic] = await Promise.all([
      client.request(`/appPriceSchedules/${scheduleId}/manualPrices`, { params }),
      client.request(`/appPriceSchedules/${scheduleId}/automaticPrices`, { params }),
    ]);
    return {
      priceScheduleId: scheduleId,
      baseTerritory: includedResource(schedule, schedule.data, 'baseTerritory')?.id,
      manualPrices: priceRows(manual),
      automaticPrices: priceRows(automatic),
    };
  },
};

const getAppPricePoints: ToolDef = {
  name: 'apple_get_app_price_points',
  description:
    'List available price points for an app, per territory. Use the returned price point ID together with its territory as the baseTerritory for apple_set_price.',
  schema: z.object({
    appId: z.string().describe('App ID'),
    territoryFilter: z.string().optional().describe('Filter by territory ID, e.g. USA (comma-separated for several)'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = { include: 'territory' };
    if (args.territoryFilter) params['filter[territory]'] = args.territoryFilter;
    pageParams(args, params);
    return client.request(`/apps/${args.appId}/appPricePoints`, { params });
  },
};

const setAppPrice: ToolDef = {
  name: 'apple_set_price',
  description:
    'Set app price by creating an app price schedule. Takes a price point ID from apple_get_app_price_points plus the matching base territory. The legacy price-tier model (appPriceTiers) was retired.',
  schema: z.object({
    appId: z.string().describe('App ID'),
    pricePointId: z.string().describe('Price point ID from apple_get_app_price_points'),
    baseTerritoryId: z.string().describe('Base territory ID that the price point belongs to, e.g. USA'),
    startDate: z.string().optional().describe('ISO 8601 start date (omit to start immediately)'),
  }),
  handler: async (client, args) => {
    return client.request('/appPriceSchedules', {
      method: 'POST',
      body: {
        data: {
          type: 'appPriceSchedules',
          relationships: {
            app: { data: { type: 'apps', id: args.appId } },
            baseTerritory: { data: { type: 'territories', id: args.baseTerritoryId } },
            manualPrices: {
              data: [{ type: 'appPrices', id: '${price-0}' }],
            },
          },
        },
        included: [
          {
            type: 'appPrices',
            id: '${price-0}',
            attributes: {
              startDate: args.startDate ?? null,
            },
            relationships: {
              appPricePoint: {
                data: { type: 'appPricePoints', id: args.pricePointId },
              },
            },
          },
        ],
      },
    });
  },
};

const listTerritoryAvailability: ToolDef = {
  name: 'apple_list_availability',
  description:
    'List the availability of the app in every territory (available true/false, content statuses, release and pre-order dates), and whether it becomes available in new territories automatically',
  schema: z.object({
    appId: z.string().describe('App ID'),
  }),
  handler: async (client, args) => {
    const availability = await client.request(`/apps/${args.appId}/appAvailabilityV2`);
    const availabilityId = availability?.data?.id;
    if (!availabilityId) throw new Error(`Apple returned no availability for app ${args.appId}`);
    // Including the territories above is capped at 50 and has no territory IDs.
    const response = await client.request(`${V2_BASE}/appAvailabilities/${availabilityId}/territoryAvailabilities`, {
      params: { include: 'territory', limit: '200' },
    });
    const territories = (response?.data ?? []).map((item: any) => ({
      territory: item.relationships?.territory?.data?.id,
      ...item.attributes,
    }));
    return {
      availabilityId,
      availableInNewTerritories: availability.data.attributes?.availableInNewTerritories,
      total: response?.meta?.paging?.total ?? territories.length,
      hasMore: Boolean(response?.links?.next),
      territories,
    };
  },
};

// ═══════════════════════════════════════════
// 9. Customer Reviews
// ═══════════════════════════════════════════

const listCustomerReviews: ToolDef = {
  name: 'apple_list_reviews',
  description: 'List customer reviews for an app',
  schema: z.object({
    appId: z.string().describe('App ID'),
    sort: z.enum(['createdDate', '-createdDate', 'rating', '-rating']).optional(),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    if (args.sort) params['sort'] = args.sort;
    pageParams(args, params);
    return client.request(`/apps/${args.appId}/customerReviews`, { params });
  },
};

const respondToReview: ToolDef = {
  name: 'apple_respond_to_review',
  description: 'Respond to a customer review',
  schema: z.object({
    reviewId: z.string().describe('Customer Review ID'),
    responseBody: z.string().describe('Response text'),
  }),
  handler: async (client, args) => {
    return client.request('/customerReviewResponses', {
      method: 'POST',
      body: {
        data: {
          type: 'customerReviewResponses',
          attributes: { responseBody: args.responseBody },
          relationships: {
            review: {
              data: { type: 'customerReviews', id: args.reviewId },
            },
          },
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 10. App Info Localizations
// ═══════════════════════════════════════════

const listAppInfoLocalizations: ToolDef = {
  name: 'apple_list_app_info_localizations',
  description: 'List app info localizations (app name, subtitle, privacy policy URL)',
  schema: z.object({
    appInfoId: z.string().describe('AppInfo ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/appInfos/${args.appInfoId}/appInfoLocalizations`, { params: pageParams(args) });
  },
};

const updateAppInfoLocalization: ToolDef = {
  name: 'apple_update_app_info_localization',
  description: 'Update app name, subtitle, or privacy policy URL for a locale',
  schema: z.object({
    localizationId: z.string().describe('AppInfo Localization ID'),
    name: z.string().optional().describe('App name'),
    subtitle: z.string().optional().describe('App subtitle'),
    privacyPolicyUrl: z.string().optional(),
    privacyPolicyText: z.string().optional(),
  }),
  handler: async (client, args) => {
    const { localizationId, ...attributes } = args;
    return client.request(`/appInfoLocalizations/${localizationId}`, {
      method: 'PATCH',
      body: {
        data: {
          type: 'appInfoLocalizations',
          id: localizationId,
          attributes,
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 11. Bundle ID Capabilities
// ═══════════════════════════════════════════

const listBundleIdCapabilities: ToolDef = {
  name: 'apple_list_bundle_id_capabilities',
  description: 'List capabilities for a bundle ID',
  schema: z.object({
    bundleIdId: z.string().describe('Bundle ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/bundleIds/${args.bundleIdId}/bundleIdCapabilities`, { params: pageParams(args) });
  },
};

const enableCapability: ToolDef = {
  name: 'apple_enable_capability',
  description: 'Enable a capability on a bundle ID',
  schema: z.object({
    bundleIdId: z.string().describe('Bundle ID'),
    capabilityType: z.string().describe('Capability type (e.g. ICLOUD, PUSH_NOTIFICATIONS, IN_APP_PURCHASE, GAME_CENTER, WALLET, MAPS, ASSOCIATED_DOMAINS, PERSONAL_VPN, APP_GROUPS, HEALTHKIT, HOMEKIT, WIRELESS_ACCESSORY_CONFIGURATION, APPLE_PAY, DATA_PROTECTION, SIRIKIT, NETWORK_EXTENSIONS, MULTIPATH, HOT_SPOT, NFC_TAG_READING, CLASSKIT, AUTOFILL_CREDENTIAL_PROVIDER, ACCESS_WIFI_INFORMATION, NETWORK_CUSTOM_PROTOCOL, COREMEDIA_HLS_LOW_LATENCY, SYSTEM_EXTENSION_INSTALL, USER_MANAGEMENT, APPLE_ID_AUTH)'),
    settings: z.array(z.any()).optional().describe('Capability-specific settings'),
  }),
  handler: async (client, args) => {
    const body: any = {
      data: {
        type: 'bundleIdCapabilities',
        attributes: { capabilityType: args.capabilityType },
        relationships: {
          bundleId: { data: { type: 'bundleIds', id: args.bundleIdId } },
        },
      },
    };
    if (args.settings) {
      body.data.attributes.settings = args.settings;
    }
    return client.request('/bundleIdCapabilities', { method: 'POST', body });
  },
};

const disableCapability: ToolDef = {
  name: 'apple_disable_capability',
  description: 'Disable a capability on a bundle ID',
  schema: z.object({
    capabilityId: z.string().describe('Bundle ID Capability ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/bundleIdCapabilities/${args.capabilityId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 12. Certificates
// ═══════════════════════════════════════════

const listCertificates: ToolDef = {
  name: 'apple_list_certificates',
  description: 'List certificates',
  schema: z.object({
    certificateType: z.string().optional().describe('Filter by certificate type (e.g. IOS_DEVELOPMENT, IOS_DISTRIBUTION, MAC_APP_DISTRIBUTION, MAC_INSTALLER_DISTRIBUTION, MAC_APP_DEVELOPMENT, DEVELOPER_ID_KEXT, DEVELOPER_ID_APPLICATION)'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    if (args.certificateType) params['filter[certificateType]'] = args.certificateType;
    return client.request('/certificates', { params: pageParams(args, params) });
  },
};

const createCertificate: ToolDef = {
  name: 'apple_create_certificate',
  description: 'Create a certificate',
  schema: z.object({
    csrContent: z.string().describe('Certificate Signing Request (CSR) content'),
    certificateType: z.string().describe('Certificate type (e.g. IOS_DEVELOPMENT, IOS_DISTRIBUTION, MAC_APP_DISTRIBUTION, DEVELOPER_ID_APPLICATION)'),
  }),
  handler: async (client, args) => {
    return client.request('/certificates', {
      method: 'POST',
      body: {
        data: {
          type: 'certificates',
          attributes: {
            csrContent: args.csrContent,
            certificateType: args.certificateType,
          },
        },
      },
    });
  },
};

const revokeCertificate: ToolDef = {
  name: 'apple_revoke_certificate',
  description: 'Revoke a certificate',
  schema: z.object({
    certificateId: z.string().describe('Certificate ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/certificates/${args.certificateId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 13. Provisioning Profiles
// ═══════════════════════════════════════════

const listProfiles: ToolDef = {
  name: 'apple_list_profiles',
  description: 'List provisioning profiles',
  schema: z.object({
    profileType: z.string().optional().describe('Filter by profile type (e.g. IOS_APP_DEVELOPMENT, IOS_APP_STORE, IOS_APP_ADHOC, IOS_APP_INHOUSE, MAC_APP_DEVELOPMENT, MAC_APP_STORE, MAC_APP_DIRECT, TVOS_APP_DEVELOPMENT, TVOS_APP_STORE, TVOS_APP_ADHOC, TVOS_APP_INHOUSE, MAC_CATALYST_APP_DEVELOPMENT, MAC_CATALYST_APP_STORE, MAC_CATALYST_APP_DIRECT)'),
    name: z.string().optional().describe('Filter by profile name'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    if (args.profileType) params['filter[profileType]'] = args.profileType;
    if (args.name) params['filter[name]'] = args.name;
    return client.request('/profiles', { params: pageParams(args, params) });
  },
};

const createProfile: ToolDef = {
  name: 'apple_create_profile',
  description: 'Create a provisioning profile',
  schema: z.object({
    name: z.string().describe('Profile name'),
    profileType: z.string().describe('Profile type (e.g. IOS_APP_DEVELOPMENT, IOS_APP_STORE)'),
    bundleIdId: z.string().describe('Bundle ID'),
    certificateIds: z.array(z.string()).describe('Array of certificate IDs'),
    deviceIds: z.array(z.string()).optional().describe('Array of device IDs (required for development profiles)'),
  }),
  handler: async (client, args) => {
    const relationships: any = {
      bundleId: { data: { type: 'bundleIds', id: args.bundleIdId } },
      certificates: { data: args.certificateIds.map((id: string) => ({ type: 'certificates', id })) },
    };
    if (args.deviceIds && args.deviceIds.length > 0) {
      relationships.devices = { data: args.deviceIds.map((id: string) => ({ type: 'devices', id })) };
    }
    return client.request('/profiles', {
      method: 'POST',
      body: {
        data: {
          type: 'profiles',
          attributes: {
            name: args.name,
            profileType: args.profileType,
          },
          relationships,
        },
      },
    });
  },
};

const deleteProfile: ToolDef = {
  name: 'apple_delete_profile',
  description: 'Delete a provisioning profile',
  schema: z.object({
    profileId: z.string().describe('Profile ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/profiles/${args.profileId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 14. Devices
// ═══════════════════════════════════════════

const listDevices: ToolDef = {
  name: 'apple_list_devices',
  description: 'List registered devices',
  schema: z.object({
    platform: z.enum(['IOS', 'MAC_OS']).optional().describe('Filter by platform'),
    status: z.enum(['ENABLED', 'DISABLED']).optional().describe('Filter by status'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    if (args.platform) params['filter[platform]'] = args.platform;
    if (args.status) params['filter[status]'] = args.status;
    return client.request('/devices', { params: pageParams(args, params) });
  },
};

const registerDevice: ToolDef = {
  name: 'apple_register_device',
  description: 'Register a new device',
  schema: z.object({
    name: z.string().describe('Device name'),
    platform: z.enum(['IOS', 'MAC_OS']).describe('Platform'),
    udid: z.string().describe('Device UDID'),
  }),
  handler: async (client, args) => {
    return client.request('/devices', {
      method: 'POST',
      body: {
        data: {
          type: 'devices',
          attributes: {
            name: args.name,
            platform: args.platform,
            udid: args.udid,
          },
        },
      },
    });
  },
};

const updateDevice: ToolDef = {
  name: 'apple_update_device',
  description: 'Update device name or status',
  schema: z.object({
    deviceId: z.string().describe('Device ID'),
    name: z.string().optional().describe('New device name'),
    status: z.enum(['ENABLED', 'DISABLED']).optional().describe('New status'),
  }),
  handler: async (client, args) => {
    const { deviceId, ...attributes } = args;
    return client.request(`/devices/${deviceId}`, {
      method: 'PATCH',
      body: {
        data: {
          type: 'devices',
          id: deviceId,
          attributes,
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 15. TestFlight - Beta Groups
// ═══════════════════════════════════════════

const listBetaGroups: ToolDef = {
  name: 'apple_list_beta_groups',
  description: 'List beta groups',
  schema: z.object({
    appId: z.string().optional().describe('Filter by app ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    if (args.appId) params['filter[app]'] = args.appId;
    return client.request('/betaGroups', { params: pageParams(args, params) });
  },
};

const createBetaGroup: ToolDef = {
  name: 'apple_create_beta_group',
  description: 'Create a beta group',
  schema: z.object({
    appId: z.string().describe('App ID'),
    name: z.string().describe('Group name'),
    isInternalGroup: z.boolean().optional().describe('Internal group: only App Store Connect users of your team can be added'),
    hasAccessToAllBuilds: z.boolean().optional().describe('Auto-enable all new builds'),
    publicLinkEnabled: z.boolean().optional().describe('Enable public TestFlight link (external groups only)'),
    publicLinkLimit: z.number().int().min(1).max(10000).optional().describe('Max testers via public link; also turns the limit on'),
    feedbackEnabled: z.boolean().optional().describe('Enable feedback'),
  }),
  handler: async (client, args) => {
    const { appId, ...attributes } = args;
    // Apple keeps the switch separate from the number.
    if (attributes.publicLinkLimit !== undefined) attributes.publicLinkLimitEnabled = true;
    return client.request('/betaGroups', {
      method: 'POST',
      body: {
        data: {
          type: 'betaGroups',
          attributes,
          relationships: {
            app: { data: { type: 'apps', id: appId } },
          },
        },
      },
    });
  },
};

const deleteBetaGroup: ToolDef = {
  name: 'apple_delete_beta_group',
  description: 'Delete a beta group',
  schema: z.object({
    betaGroupId: z.string().describe('Beta Group ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/betaGroups/${args.betaGroupId}`, { method: 'DELETE' });
    return { success: true };
  },
};

const addBetaTestersToGroup: ToolDef = {
  name: 'apple_add_beta_testers_to_group',
  description: 'Add beta testers to a group',
  schema: z.object({
    betaGroupId: z.string().describe('Beta Group ID'),
    betaTesterIds: z.array(z.string()).describe('Array of beta tester IDs'),
  }),
  handler: async (client, args) => {
    return client.request(`/betaGroups/${args.betaGroupId}/relationships/betaTesters`, {
      method: 'POST',
      body: {
        data: args.betaTesterIds.map((id: string) => ({ type: 'betaTesters', id })),
      },
    });
  },
};

const removeBetaTestersFromGroup: ToolDef = {
  name: 'apple_remove_beta_testers_from_group',
  description: 'Remove beta testers from a group',
  schema: z.object({
    betaGroupId: z.string().describe('Beta Group ID'),
    betaTesterIds: z.array(z.string()).describe('Array of beta tester IDs'),
  }),
  handler: async (client, args) => {
    return client.request(`/betaGroups/${args.betaGroupId}/relationships/betaTesters`, {
      method: 'DELETE',
      body: {
        data: args.betaTesterIds.map((id: string) => ({ type: 'betaTesters', id })),
      },
    });
  },
};

/**
 * Adds or removes one build in several beta groups. Apple's relationship endpoint is
 * per group, so groups are processed in order; a failure names the groups already
 * changed so the caller can reconcile instead of guessing.
 */
async function changeBuildBetaGroups(
  client: AppleClient,
  method: 'POST' | 'DELETE',
  buildId: string,
  betaGroupIds: string[],
): Promise<{ buildId: string; betaGroupIds: string[] }> {
  const done: string[] = [];
  for (const betaGroupId of betaGroupIds) {
    try {
      await client.request(`/betaGroups/${betaGroupId}/relationships/builds`, {
        method,
        body: { data: [{ type: 'builds', id: buildId }] },
      });
      done.push(betaGroupId);
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `${reason} (beta group ${betaGroupId}; already ${method === 'POST' ? 'added to' : 'removed from'}: ${done.length ? done.join(', ') : 'none'})`,
        { cause: err },
      );
    }
  }
  return { buildId, betaGroupIds: done };
}

const addBuildToBetaGroups: ToolDef = {
  name: 'apple_add_build_to_beta_groups',
  description: 'Add a build to one or more TestFlight beta groups (makes the build available to the testers in those groups)',
  schema: z.object({
    buildId: z.string().describe('Build ID'),
    betaGroupIds: z.array(z.string()).min(1).describe('Array of beta group IDs'),
  }),
  handler: async (client, args) => changeBuildBetaGroups(client, 'POST', args.buildId, args.betaGroupIds),
};

const removeBuildFromBetaGroups: ToolDef = {
  name: 'apple_remove_build_from_beta_groups',
  description: 'Remove a build from one or more TestFlight beta groups',
  schema: z.object({
    buildId: z.string().describe('Build ID'),
    betaGroupIds: z.array(z.string()).min(1).describe('Array of beta group IDs'),
  }),
  handler: async (client, args) => changeBuildBetaGroups(client, 'DELETE', args.buildId, args.betaGroupIds),
};

const listBuildBetaLocalizations: ToolDef = {
  name: 'apple_list_build_beta_localizations',
  description: 'List the TestFlight "What to Test" localizations (betaBuildLocalizations) of a build',
  schema: z.object({
    buildId: z.string().describe('Build ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    pageParams(args, params);
    return client.request(`/builds/${args.buildId}/betaBuildLocalizations`, { params });
  },
};

const setBuildWhatsNew: ToolDef = {
  name: 'apple_set_build_whats_new',
  description: 'Set the TestFlight "What to Test" text (whatsNew) of a build for one locale. Updates the existing localization for that locale, or creates it when missing.',
  schema: z.object({
    buildId: z.string().describe('Build ID'),
    locale: z.string().min(1).describe('Locale (e.g. en-US, ja)'),
    whatsNew: z.string().min(1).max(4000).describe('What to Test text (up to 4000 characters)'),
  }),
  handler: async (client, args) => {
    // 200 is the API maximum, above any number of locales a build can have.
    const existing: any = await client.request(`/builds/${args.buildId}/betaBuildLocalizations`, {
      params: { limit: '200' },
    });
    const match = (existing?.data ?? []).find((item: any) => item?.attributes?.locale === args.locale);
    if (match?.id) {
      return client.request(`/betaBuildLocalizations/${match.id}`, {
        method: 'PATCH',
        body: {
          data: { type: 'betaBuildLocalizations', id: match.id, attributes: { whatsNew: args.whatsNew } },
        },
      });
    }
    return client.request('/betaBuildLocalizations', {
      method: 'POST',
      body: {
        data: {
          type: 'betaBuildLocalizations',
          attributes: { locale: args.locale, whatsNew: args.whatsNew },
          relationships: { build: { data: { type: 'builds', id: args.buildId } } },
        },
      },
    });
  },
};

// ═══════════════════════════════════════════
// 16. TestFlight - Beta Testers
// ═══════════════════════════════════════════

const listBetaTesters: ToolDef = {
  name: 'apple_list_beta_testers',
  description: 'List beta testers',
  schema: z.object({
    email: z.string().optional().describe('Filter by email'),
    appId: z.string().optional().describe('Filter by app ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = {};
    if (args.email) params['filter[email]'] = args.email;
    if (args.appId) params['filter[apps]'] = args.appId;
    return client.request('/betaTesters', { params: pageParams(args, params) });
  },
};

const inviteBetaTester: ToolDef = {
  name: 'apple_invite_beta_tester',
  description: 'Invite a beta tester',
  schema: z.object({
    email: z.string().describe('Tester email'),
    firstName: z.string().optional().describe('First name'),
    lastName: z.string().optional().describe('Last name'),
    betaGroupIds: z.array(z.string()).describe('Array of beta group IDs'),
  }),
  handler: async (client, args) => {
    const { betaGroupIds, ...attributes } = args;
    return client.request('/betaTesters', {
      method: 'POST',
      body: {
        data: {
          type: 'betaTesters',
          attributes,
          relationships: {
            betaGroups: { data: betaGroupIds.map((id: string) => ({ type: 'betaGroups', id })) },
          },
        },
      },
    });
  },
};

const deleteBetaTester: ToolDef = {
  name: 'apple_delete_beta_tester',
  description: 'Delete a beta tester',
  schema: z.object({
    betaTesterId: z.string().describe('Beta Tester ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/betaTesters/${args.betaTesterId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 17. In-App Purchases
// ═══════════════════════════════════════════

const listIAP: ToolDef = {
  name: 'apple_list_iap',
  description: 'List in-app purchases for an app',
  schema: z.object({
    appId: z.string().describe('App ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/apps/${args.appId}/inAppPurchasesV2`, { params: pageParams(args) });
  },
};

const createIAP: ToolDef = {
  name: 'apple_create_iap',
  description: 'Create an in-app purchase',
  schema: z.object({
    appId: z.string().describe('App ID'),
    name: z.string().describe('IAP name'),
    productId: z.string().describe('Product ID (e.g. com.example.app.coins100)'),
    inAppPurchaseType: z.enum(['CONSUMABLE', 'NON_CONSUMABLE', 'NON_RENEWING_SUBSCRIPTION']).describe('IAP type'),
  }),
  handler: async (client, args) => {
    const { appId, ...attributes } = args;
    return client.request(`${V2_BASE}/inAppPurchases`, {
      method: 'POST',
      body: {
        data: {
          type: 'inAppPurchases',
          attributes,
          relationships: {
            app: { data: { type: 'apps', id: appId } },
          },
        },
      },
    });
  },
};

const getIAP: ToolDef = {
  name: 'apple_get_iap',
  description: 'Get in-app purchase details',
  schema: z.object({
    iapId: z.string().describe('In-App Purchase ID'),
  }),
  handler: async (client, args) => {
    return client.request(`${V2_BASE}/inAppPurchases/${args.iapId}`);
  },
};

const deleteIAP: ToolDef = {
  name: 'apple_delete_iap',
  description: 'Delete an in-app purchase',
  schema: z.object({
    iapId: z.string().describe('In-App Purchase ID'),
  }),
  handler: async (client, args) => {
    await client.request(`${V2_BASE}/inAppPurchases/${args.iapId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 18. Subscription Groups
// ═══════════════════════════════════════════

const listSubscriptionGroups: ToolDef = {
  name: 'apple_list_subscription_groups',
  description: 'List subscription groups for an app with their subscriptions (IDs, product IDs, state), up to 50 subscriptions per group',
  schema: z.object({
    appId: z.string().describe('App ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/apps/${args.appId}/subscriptionGroups`, {
      params: pageParams(args, { include: 'subscriptions', 'limit[subscriptions]': '50' }),
    });
  },
};

const createSubscriptionGroup: ToolDef = {
  name: 'apple_create_subscription_group',
  description: 'Create a subscription group',
  schema: z.object({
    appId: z.string().describe('App ID'),
    referenceName: z.string().describe('Reference name'),
  }),
  handler: async (client, args) => {
    const { appId, ...attributes } = args;
    return client.request('/subscriptionGroups', {
      method: 'POST',
      body: {
        data: {
          type: 'subscriptionGroups',
          attributes,
          relationships: {
            app: { data: { type: 'apps', id: appId } },
          },
        },
      },
    });
  },
};

const deleteSubscriptionGroup: ToolDef = {
  name: 'apple_delete_subscription_group',
  description: 'Delete a subscription group',
  schema: z.object({
    groupId: z.string().describe('Subscription Group ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/subscriptionGroups/${args.groupId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 19. Accessibility Declarations
// ═══════════════════════════════════════════

const accessibilityBooleanFields = {
  supportsAudioDescriptions: z.boolean().optional(),
  supportsCaptions: z.boolean().optional(),
  supportsDarkInterface: z.boolean().optional(),
  supportsDifferentiateWithoutColorAlone: z.boolean().optional(),
  supportsLargerText: z.boolean().optional(),
  supportsReducedMotion: z.boolean().optional(),
  supportsSufficientContrast: z.boolean().optional(),
  supportsVoiceControl: z.boolean().optional(),
  supportsVoiceover: z.boolean().optional(),
};

const listAccessibilityDeclarations: ToolDef = {
  name: 'apple_list_accessibility_declarations',
  description: 'List accessibility nutrition label declarations for an app, one per device family',
  schema: z.object({
    appId: z.string().describe('App ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/apps/${args.appId}/accessibilityDeclarations`, { params: pageParams(args) });
  },
};

const createAccessibilityDeclaration: ToolDef = {
  name: 'apple_create_accessibility_declaration',
  description:
    'Create an accessibility nutrition label declaration for an app on a specific device family (Accessibility Nutrition Labels)',
  schema: z.object({
    appId: z.string().describe('App ID'),
    deviceFamily: z.enum(['IPHONE', 'IPAD', 'APPLE_TV', 'APPLE_WATCH', 'MAC', 'VISION']).describe('Device family this declaration applies to'),
    ...accessibilityBooleanFields,
  }),
  handler: async (client, args) => {
    const { appId, ...attributes } = args;
    return client.request('/accessibilityDeclarations', {
      method: 'POST',
      body: {
        data: {
          type: 'accessibilityDeclarations',
          attributes,
          relationships: {
            app: { data: { type: 'apps', id: appId } },
          },
        },
      },
    });
  },
};

const updateAccessibilityDeclaration: ToolDef = {
  name: 'apple_update_accessibility_declaration',
  description: 'Update an existing accessibility nutrition label declaration, or publish it with publish=true (new declarations are drafts)',
  schema: z.object({
    declarationId: z.string().describe('Accessibility Declaration ID'),
    ...accessibilityBooleanFields,
    publish: z.boolean().optional().describe('true publishes the draft declaration on the App Store'),
  }),
  handler: async (client, args) => {
    const { declarationId, ...attributes } = args;
    return client.request(`/accessibilityDeclarations/${declarationId}`, {
      method: 'PATCH',
      body: {
        data: {
          type: 'accessibilityDeclarations',
          id: declarationId,
          attributes,
        },
      },
    });
  },
};

const deleteAccessibilityDeclaration: ToolDef = {
  name: 'apple_delete_accessibility_declaration',
  description: 'Delete an accessibility nutrition label declaration',
  schema: z.object({
    declarationId: z.string().describe('Accessibility Declaration ID'),
  }),
  handler: async (client, args) => {
    await client.request(`/accessibilityDeclarations/${args.declarationId}`, { method: 'DELETE' });
    return { success: true };
  },
};

// ═══════════════════════════════════════════
// 20. Price Points (for offer code / win-back offer prices)
// ═══════════════════════════════════════════

const getSubscriptionPricePoints: ToolDef = {
  name: 'apple_get_subscription_price_points',
  description:
    'List available price points for a subscription, per territory. Use the returned IDs (with a territory ID) to build the prices for apple_create_subscription_offer_code. Set territoryFilter or a small limit: the full list is very large.',
  schema: z.object({
    subscriptionId: z.string().describe('Subscription ID'),
    territoryFilter: z.string().optional().describe('Filter by territory ID, e.g. USA'),
    ...pageFields(8000),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = { include: 'territory' };
    if (args.territoryFilter) params['filter[territory]'] = args.territoryFilter;
    return client.request(`/subscriptions/${args.subscriptionId}/pricePoints`, { params: pageParams(args, params) });
  },
};

const getIAPPricePoints: ToolDef = {
  name: 'apple_get_iap_price_points',
  description:
    'List available price points for an in-app purchase, per territory. Use the returned IDs (with a territory ID) to build the prices for apple_create_iap_offer_code. Set territoryFilter or a small limit: the full list is very large.',
  schema: z.object({
    iapId: z.string().describe('In-App Purchase ID'),
    territoryFilter: z.string().optional().describe('Filter by territory ID, e.g. USA'),
    ...pageFields(8000),
  }),
  handler: async (client, args) => {
    const params: Record<string, string> = { include: 'territory' };
    if (args.territoryFilter) params['filter[territory]'] = args.territoryFilter;
    return client.request(`${V2_BASE}/inAppPurchases/${args.iapId}/pricePoints`, { params: pageParams(args, params) });
  },
};

// ═══════════════════════════════════════════
// 21. Subscription & IAP Offer Codes
// ═══════════════════════════════════════════

const offerPriceEntry = z.strictObject({
  territoryId: z.string().describe('Territory ID, e.g. USA'),
  pricePointId: z.string().describe('Price point ID from apple_get_subscription_price_points / apple_get_iap_price_points'),
});

/**
 * offer code 作成時の価格を、JSON:API の relationships.prices.data（参照）と included（実体）の組へ変換する。
 * subscription / IAP で違うのは価格リソースの type と price point 側の relationship キー・type だけ。
 * body は JSON.stringify されて送信されるため、各オブジェクトのキー順
 * （type → id → relationships、relationships 内は territory → price point）を変えないこと。
 */
function buildOfferCodePrices(
  prices: Array<z.infer<typeof offerPriceEntry>>,
  priceType: string,
  pricePointKey: string,
  pricePointType: string,
) {
  // Apple only accepts IDs of not-yet-created resources in the literal form ${...}.
  const localId = (index: number) => '${price-' + index + '}';
  return {
    references: prices.map((_, i) => ({ type: priceType, id: localId(i) })),
    included: prices.map((price, i) => ({
      type: priceType,
      id: localId(i),
      relationships: {
        territory: { data: { type: 'territories', id: price.territoryId } },
        [pricePointKey]: { data: { type: pricePointType, id: price.pricePointId } },
      },
    })),
  };
}

const listSubscriptionOfferCodes: ToolDef = {
  name: 'apple_list_subscription_offer_codes',
  description: 'List custom/one-time-use offer codes configured for a subscription',
  schema: z.object({
    subscriptionId: z.string().describe('Subscription ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/subscriptions/${args.subscriptionId}/offerCodes`, { params: pageParams(args) });
  },
};

const getSubscriptionOfferCode: ToolDef = {
  name: 'apple_get_subscription_offer_code',
  description: 'Get details of a subscription offer code',
  schema: z.object({
    offerCodeId: z.string().describe('Subscription Offer Code ID'),
  }),
  handler: async (client, args) => {
    return client.request(`/subscriptionOfferCodes/${args.offerCodeId}`);
  },
};

const createSubscriptionOfferCode: ToolDef = {
  name: 'apple_create_subscription_offer_code',
  description:
    'Create a subscription offer code (custom or one-time-use codes distributed outside the App Store). Requires per-territory prices — look them up first with apple_get_subscription_price_points.',
  schema: z.object({
    subscriptionId: z.string().describe('Subscription ID'),
    name: z.string().describe('Internal reference name for the offer code'),
    customerEligibilities: z.array(z.enum(['NEW', 'EXISTING', 'EXPIRED'])).describe('Which customers are eligible'),
    offerEligibility: z.enum(['STACK_WITH_INTRO_OFFERS', 'REPLACE_INTRO_OFFERS']).describe('How this offer interacts with introductory offers'),
    duration: z.enum(['THREE_DAYS', 'ONE_WEEK', 'TWO_WEEKS', 'ONE_MONTH', 'TWO_MONTHS', 'THREE_MONTHS', 'SIX_MONTHS', 'ONE_YEAR']).describe('Billing period duration of the offer'),
    offerMode: z.enum(['PAY_AS_YOU_GO', 'PAY_UP_FRONT', 'FREE_TRIAL']).describe('Offer pricing mode'),
    numberOfPeriods: z.number().describe('Number of billing periods the offer applies for'),
    autoRenewEnabled: z.boolean().optional().describe('Whether the subscription auto-renews after the offer period'),
    prices: z.array(offerPriceEntry).describe('Per-territory prices for the offer'),
  }),
  handler: async (client, args) => {
    const { subscriptionId, prices, ...attributes } = args;
    const offerPrices = buildOfferCodePrices(prices, 'subscriptionOfferCodePrices', 'subscriptionPricePoint', 'subscriptionPricePoints');
    return client.request('/subscriptionOfferCodes', {
      method: 'POST',
      body: {
        data: {
          type: 'subscriptionOfferCodes',
          attributes,
          relationships: {
            subscription: { data: { type: 'subscriptions', id: subscriptionId } },
            prices: { data: offerPrices.references },
          },
        },
        included: offerPrices.included,
      },
    });
  },
};

const listIAPOfferCodes: ToolDef = {
  name: 'apple_list_iap_offer_codes',
  description: 'List custom/one-time-use offer codes configured for an in-app purchase',
  schema: z.object({
    iapId: z.string().describe('In-App Purchase ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`${V2_BASE}/inAppPurchases/${args.iapId}/offerCodes`, { params: pageParams(args) });
  },
};

const getIAPOfferCode: ToolDef = {
  name: 'apple_get_iap_offer_code',
  description: 'Get details of an in-app purchase offer code',
  schema: z.object({
    offerCodeId: z.string().describe('In-App Purchase Offer Code ID'),
  }),
  handler: async (client, args) => {
    return client.request(`/inAppPurchaseOfferCodes/${args.offerCodeId}`);
  },
};

const createIAPOfferCode: ToolDef = {
  name: 'apple_create_iap_offer_code',
  description:
    'Create an offer code for a consumable/non-consumable/non-renewing-subscription in-app purchase. Requires per-territory prices — look them up first with apple_get_iap_price_points.',
  schema: z.object({
    iapId: z.string().describe('In-App Purchase ID'),
    name: z.string().describe('Internal reference name for the offer code'),
    customerEligibilities: z.array(z.enum(['NON_SPENDER', 'ACTIVE_SPENDER', 'CHURNED_SPENDER'])).describe('Which customers are eligible'),
    prices: z.array(offerPriceEntry).describe('Per-territory prices for the offer'),
  }),
  handler: async (client, args) => {
    const { iapId, prices, ...attributes } = args;
    const offerPrices = buildOfferCodePrices(prices, 'inAppPurchaseOfferPrices', 'pricePoint', 'inAppPurchasePricePoints');
    return client.request('/inAppPurchaseOfferCodes', {
      method: 'POST',
      body: {
        data: {
          type: 'inAppPurchaseOfferCodes',
          attributes,
          relationships: {
            inAppPurchase: { data: { type: 'inAppPurchases', id: iapId } },
            prices: { data: offerPrices.references },
          },
        },
        included: offerPrices.included,
      },
    });
  },
};

// ═══════════════════════════════════════════
// 22. Win-Back Offers
// ═══════════════════════════════════════════

const listWinBackOffers: ToolDef = {
  name: 'apple_list_win_back_offers',
  description: 'List win-back offers configured for a subscription (offers to bring back churned/expired subscribers)',
  schema: z.object({
    subscriptionId: z.string().describe('Subscription ID'),
    ...pageFields(),
  }),
  handler: async (client, args) => {
    return client.request(`/subscriptions/${args.subscriptionId}/winBackOffers`, { params: pageParams(args) });
  },
};

const getWinBackOffer: ToolDef = {
  name: 'apple_get_win_back_offer',
  description: 'Get details of a win-back offer',
  schema: z.object({
    offerId: z.string().describe('Win-Back Offer ID'),
  }),
  handler: async (client, args) => {
    return client.request(`/winBackOffers/${args.offerId}`);
  },
};

// ═══════════════════════════════════════════
// Export all tools
// ═══════════════════════════════════════════

export const appleTools: ToolDef[] = [
  // App Management
  listApps, getApp, getAppInfo, updateAppInfoCategory,
  // Bundle IDs
  listBundleIds, createBundleId,
  // Versions & Localizations
  listVersions, createVersion,
  listVersionLocalizations, createVersionLocalization, updateVersionLocalization,
  // App Info Localizations (name, subtitle)
  listAppInfoLocalizations, updateAppInfoLocalization,
  // Screenshots
  listScreenshotSets, createScreenshotSet, uploadScreenshot, deleteScreenshot,
  // Builds
  listBuilds, assignBuild,
  // Age Rating & Review Info
  getAgeRating, updateAgeRating, getReviewDetail, updateReviewDetail,
  // Submission
  listReviewSubmissions, submitForReview, cancelSubmission, releaseVersion,
  // Pricing & Availability
  getAppPricing, getAppPricePoints, setAppPrice, listTerritoryAvailability,
  // Customer Reviews
  listCustomerReviews, respondToReview,
  // Bundle ID Capabilities
  listBundleIdCapabilities, enableCapability, disableCapability,
  // Certificates
  listCertificates, createCertificate, revokeCertificate,
  // Provisioning Profiles
  listProfiles, createProfile, deleteProfile,
  // Devices
  listDevices, registerDevice, updateDevice,
  // TestFlight - Beta Groups
  listBetaGroups, createBetaGroup, deleteBetaGroup,
  addBetaTestersToGroup, removeBetaTestersFromGroup,
  // TestFlight - Builds
  addBuildToBetaGroups, removeBuildFromBetaGroups, listBuildBetaLocalizations, setBuildWhatsNew,
  // TestFlight - Beta Testers
  listBetaTesters, inviteBetaTester, deleteBetaTester,
  // In-App Purchases
  listIAP, createIAP, getIAP, deleteIAP,
  // Subscription Groups
  listSubscriptionGroups, createSubscriptionGroup, deleteSubscriptionGroup,
  // Accessibility Declarations
  listAccessibilityDeclarations, createAccessibilityDeclaration, updateAccessibilityDeclaration, deleteAccessibilityDeclaration,
  // Price Points
  getSubscriptionPricePoints, getIAPPricePoints,
  // Offer Codes
  listSubscriptionOfferCodes, getSubscriptionOfferCode, createSubscriptionOfferCode,
  listIAPOfferCodes, getIAPOfferCode, createIAPOfferCode,
  // Win-Back Offers
  listWinBackOffers, getWinBackOffer,
];
