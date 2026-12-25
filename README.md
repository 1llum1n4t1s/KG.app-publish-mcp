**English** | [日本語](README.ja.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md) | [한국어](README.ko.md) | [Español](README.es.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | [Português (Brasil)](README.pt-BR.md)

# @kagayoi/app-publish-mcp

[![npm version](https://img.shields.io/npm/v/%40kagayoi%2Fapp-publish-mcp)](https://www.npmjs.com/package/@kagayoi/app-publish-mcp)

A unified [MCP](https://modelcontextprotocol.io) server for **App Store Connect** and **Google Play Console**: listings, screenshots, releases, reviews, TestFlight, in-app purchases and submissions from your AI assistant.

Requires **Bun 1.4.5 or later**. Node.js and `npx` are not supported.

## Features

### Apple App Store Connect (78 tools)
| Category | Tools |
|----------|-------|
| App Management | `apple_list_apps`, `apple_get_app`, `apple_get_app_info`, `apple_update_category` |
| Bundle IDs | `apple_list_bundle_ids`, `apple_create_bundle_id` |
| Bundle ID Capabilities | `apple_list_bundle_id_capabilities`, `apple_enable_capability`, `apple_disable_capability` |
| Versions | `apple_list_versions`, `apple_create_version` |
| Version Localizations | `apple_list_version_localizations`, `apple_create_version_localization`, `apple_update_version_localization` |
| App Info Localizations | `apple_list_app_info_localizations`, `apple_update_app_info_localization` |
| Screenshots | `apple_list_screenshot_sets`, `apple_create_screenshot_set`, `apple_upload_screenshot`, `apple_delete_screenshot` |
| Builds | `apple_list_builds`, `apple_assign_build` |
| Age Rating | `apple_get_age_rating`, `apple_update_age_rating` |
| Review Info | `apple_get_review_detail`, `apple_update_review_detail` |
| Submission | `apple_list_review_submissions`, `apple_submit_for_review`, `apple_cancel_submission`, `apple_release_version` |
| Pricing | `apple_get_pricing`, `apple_get_app_price_points`, `apple_set_price`, `apple_list_availability` |
| Customer Reviews | `apple_list_reviews`, `apple_respond_to_review` |
| Certificates | `apple_list_certificates`, `apple_create_certificate`, `apple_revoke_certificate` |
| Provisioning Profiles | `apple_list_profiles`, `apple_create_profile`, `apple_delete_profile` |
| Devices | `apple_list_devices`, `apple_register_device`, `apple_update_device` |
| TestFlight Beta Groups | `apple_list_beta_groups`, `apple_create_beta_group`, `apple_delete_beta_group`, `apple_add_beta_testers_to_group`, `apple_remove_beta_testers_from_group` |
| TestFlight Builds | `apple_add_build_to_beta_groups`, `apple_remove_build_from_beta_groups`, `apple_list_build_beta_localizations`, `apple_set_build_whats_new` |
| TestFlight Beta Testers | `apple_list_beta_testers`, `apple_invite_beta_tester`, `apple_delete_beta_tester` |
| In-App Purchases | `apple_list_iap`, `apple_create_iap`, `apple_get_iap`, `apple_delete_iap` |
| Subscription Groups | `apple_list_subscription_groups`, `apple_create_subscription_group`, `apple_delete_subscription_group` |
| Accessibility Declarations | `apple_list_accessibility_declarations`, `apple_create_accessibility_declaration`, `apple_update_accessibility_declaration`, `apple_delete_accessibility_declaration` |
| Price Points | `apple_get_subscription_price_points`, `apple_get_iap_price_points` |
| Offer Codes | `apple_list_subscription_offer_codes`, `apple_get_subscription_offer_code`, `apple_create_subscription_offer_code`, `apple_list_iap_offer_codes`, `apple_get_iap_offer_code`, `apple_create_iap_offer_code` |
| Win-Back Offers | `apple_list_win_back_offers`, `apple_get_win_back_offer` |

### Google Play Console (47 tools)
| Category | Tools |
|----------|-------|
| Edit Lifecycle | `google_create_edit`, `google_commit_edit`, `google_validate_edit`, `google_delete_edit` |
| Play App Signing³ | `google_enroll_app_signing`, `google_rotate_app_signing_key` |
| App Details | `google_get_details`, `google_update_details` |
| Store Listing | `google_list_listings`, `google_get_listing`, `google_update_listing`, `google_delete_listing` |
| Country Availability | `google_get_country_availability` |
| Testers | `google_get_testers`, `google_update_testers` |
| Images | `google_list_images`, `google_upload_image`, `google_delete_image`, `google_delete_all_images` |
| Tracks & Releases | `google_list_tracks`, `google_get_track`, `google_create_release`, `google_promote_release`, `google_halt_release` |
| Bundle / APK | `google_upload_bundle`, `google_upload_apk` |
| Reviews¹ | `google_list_reviews`, `google_get_review`, `google_reply_to_review` |
| In-App Products | `google_list_iap`, `google_get_iap`, `google_create_iap`, `google_update_iap`, `google_delete_iap` |
| Subscriptions | `google_list_subscriptions`, `google_get_subscription`, `google_create_subscription`, `google_archive_subscription`, `google_activate_subscription_base_plan`, `google_deactivate_subscription_base_plan` |
| One-time Products² | `google_list_one_time_products`, `google_get_one_time_product`, `google_create_one_time_product`, `google_update_one_time_product`, `google_delete_one_time_product`, `google_activate_purchase_option`, `google_deactivate_purchase_option` |

¹ `google_list_reviews` returns only reviews of production versions that have a comment and were created or modified within the last week; `pageToken` pages within that range. Older reviews are available as CSV from Play Console. If a matching review is missing, check that the service account has the **"Reply to reviews"** permission (Play Console → Users and permissions).

² One-time Products (`monetization.onetimeproducts`) is Play's newer buy/rent model, separate from `inappproducts`. `google_create_one_time_product` rejects existing IDs (use `google_update_one_time_product`). Purchase options start as drafts: put them on sale with `google_activate_purchase_option`; `google_deactivate_purchase_option` pulls one without deleting the product.

³ Only for enterprise apps using self-hosted Google Cloud KMS keys.

### Prompts (2)
| Prompt | Description |
|--------|-------------|
| `app_release_checklist` | Guided release checklist for iOS and/or Android |
| `app_store_optimization` | ASO audit of current listing metadata with recommendations |

### Resources (2)
| URI | Description |
|-----|-------------|
| `app-publish://config` | Connected accounts, auth methods, tool counts |
| `app-publish://supported-platforms` | Tools grouped by platform |

## Setup

### 1. Run from npm

In your MCP client, use the command `bun` with the arguments `["x", "--bun", "@kagayoi/app-publish-mcp@latest"]`. If an existing registration uses `npx` or a pinned version, change it to this form.

### 2. Apple Credentials

In [App Store Connect > Keys](https://appstoreconnect.apple.com/access/integrations/api), create an API key with the **App Manager** role, download the `.p8` file, and note the **Key ID** and **Issuer ID**.

### 3. Google Credentials

You can configure only Apple or only Google. For Google, choose one:

- **Service account:** enable the **Google Play Android Developer API** in [Google Cloud Console](https://console.cloud.google.com/), create a service account JSON key, and grant it access in Play Console (**Settings > API access**).
- **OAuth:** create a Desktop app OAuth client, set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and run `bun x --bun @kagayoi/app-publish-mcp@latest auth google` on the same computer as the browser. It saves `~/.app-publish-mcp/google.json`; restart the server to load it. Alternatively pass `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` to the server.

Precedence: service account, complete OAuth environment, then saved credentials.

`auth google` messages follow `APP_PUBLISH_MCP_LANGUAGE` (for example `ja`), `LC_ALL`, `LC_MESSAGES`, `LANG`, then the OS locale (nine languages); its browser page follows `Accept-Language`. Text for the AI assistant stays English.

### 4. Add to Claude Code

Add to `.mcp.json` in your project root ([Claude Code MCP docs](https://code.claude.com/docs/en/mcp)); remove entries you do not use:

```json
{
  "mcpServers": {
    "app-publish-mcp": {
      "command": "bun",
      "args": ["x", "--bun", "@kagayoi/app-publish-mcp@latest"],
      "env": {
        "APPLE_KEY_ID": "${APPLE_KEY_ID}",
        "APPLE_ISSUER_ID": "${APPLE_ISSUER_ID}",
        "APPLE_P8_PATH": "${APPLE_P8_PATH}",
        "GOOGLE_SERVICE_ACCOUNT_PATH": "${GOOGLE_SERVICE_ACCOUNT_PATH}"
      }
    }
  }
}
```

## Usage Examples

### Submit an iOS app update

`apple_list_apps` → `apple_create_version` → `apple_update_version_localization` → `apple_assign_build` → `apple_update_review_detail` → `apple_submit_for_review`.

A version with `releaseType` `MANUAL` is not published on approval: when `apple_list_versions` shows `PENDING_DEVELOPER_RELEASE`, publish it with `apple_release_version`.

To submit a draft prepared in App Store Connect (for example a version plus subscriptions), pass its `submissionId` with `appId`, `versionId` and `platform`; all its items are submitted. If the final request fails or times out, the submission is kept and its ID reported: check App Store Connect, then retry with the same `submissionId` (one already in review is returned unchanged).

### Release an Android app

`google_create_edit` → `google_update_listing` → `google_upload_bundle` → `google_create_release` → `google_validate_edit` → `google_commit_edit`.

`google_create_release` needs `versionCodes` and defaults to a draft: to publish, set `status` to `completed`, or to `inProgress` with `userFraction` for a staged rollout.

## License

MIT
