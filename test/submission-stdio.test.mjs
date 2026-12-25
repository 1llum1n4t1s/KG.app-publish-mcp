import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Bun の --import（--preload の別名）にはファイルパスを渡す（Node 用の file URL 形式は使わない）。
const preload = path => fileURLToPath(new URL(path, import.meta.url));

for (const lostResponse of [false, true]) {
  test(`ビルド済みstdio: 4項目の提出と再実行（応答喪失=${lostResponse}）`, { timeout: 30_000 }, async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', preload('./fixtures/apple-review.mjs'),
        fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
      env: {
        APP_PUBLISH_MCP_LANGUAGE: 'en', APPLE_KEY_ID: 'fixture', APPLE_ISSUER_ID: 'fixture', APPLE_P8_PATH: 'unused-fixture-key',
        GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture', GOOGLE_REFRESH_TOKEN: 'fixture',
        REVIEW_FIXTURE_LOST_RESPONSE: lostResponse ? '1' : '0',
      },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'review-regression', version: '1.0.0' });
    let stderr = '';
    transport.stderr?.on('data', data => { stderr += data; });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      const tool = listed.tools.find(item => item.name === 'apple_submit_for_review');
      assert.ok(tool?.inputSchema.properties?.submissionId);
      const args = { appId: 'app', versionId: 'version', platform: 'IOS', submissionId: 'draft' };
      for (const submissionId of ['', '   ']) {
        const invalid = await client.callTool({ name: tool.name, arguments: { ...args, submissionId } });
        assert.equal(invalid.isError, true, '空の下書きIDで新規提出に進んではいけない');
      }
      const unknownArgument = await client.callTool({ name: tool.name, arguments: { ...args, submisionId: 'draft' } });
      assert.equal(unknownArgument.isError, true, '知らない引数を黙って捨てて提出してはいけない');
      const first = await client.callTool({ name: tool.name, arguments: args });
      const firstText = first.content.map(item => item.text ?? '').join('\n');
      if (lostResponse) {
        assert.equal(first.isError, true);
        assert.match(firstText, /draft/);
        assert.match(firstText, /submit response lost/);
      } else {
        assert.notEqual(first.isError, true, firstText);
        assert.match(firstText, /WAITING_FOR_REVIEW/);
      }
      const repeated = await client.callTool({ name: tool.name, arguments: args });
      const repeatedText = repeated.content.map(item => item.text ?? '').join('\n');
      assert.notEqual(repeated.isError, true, repeatedText);
      assert.match(repeatedText, /WAITING_FOR_REVIEW/);
      assert.match(stderr, /app-publish-mcp running/);
    } catch (error) {
      throw new Error(`${error.message}\n${stderr}`, { cause: error });
    } finally {
      await client.close();
      await transport.close();
    }
  });
}

test('ビルド済みstdio: 同一snapshotの分割uploadと両Google価格経路', { timeout: 30_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', preload('./fixtures/upload-pricing.mjs'),
      fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
    env: {
      APP_PUBLISH_MCP_LANGUAGE: 'en', APPLE_KEY_ID: 'fixture', APPLE_ISSUER_ID: 'fixture', APPLE_P8_PATH: 'unused-fixture-key',
      GOOGLE_SERVICE_ACCOUNT_PATH: '', GOOGLE_CLIENT_ID: 'partial',
      GOOGLE_CLIENT_SECRET: '', GOOGLE_REFRESH_TOKEN: '',
      ...(process.env.TEMP ? { TEMP: process.env.TEMP } : {}),
      ...(process.env.TMP ? { TMP: process.env.TMP } : {}),
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'upload-pricing-regression', version: '1.0.0' });
  let stderr = '';
  transport.stderr?.on('data', data => { stderr += data; });
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content.map(item => item.text ?? '').join('\n');
    assert.notEqual(result.isError, true, `${text}\n${stderr}`);
    return JSON.parse(text);
  };
  try {
    await client.connect(transport);
    await call('apple_upload_screenshot', {
      screenshotSetId: 'set', filePath: 'fixture-screenshot.png', fileName: 'screen.png',
    });
    const listings = [{ languageCode: 'en-US', title: 'Fixture', description: 'Fixture' }];
    const regionalConfigs = ['2000000', '3990123', '9007199254740993'].map((priceMicros, index) => ({
      regionCode: ['US', 'GB', 'JP'][index], priceMicros, currency: ['USD', 'GBP', 'JPY'][index],
    }));
    const expected = [
      { currencyCode: 'USD', units: '2', nanos: 0 },
      { currencyCode: 'GBP', units: '3', nanos: 990123000 },
      { currencyCode: 'JPY', units: '9007199254', nanos: 740993000 },
    ];
    const subscription = await call('google_create_subscription', {
      packageName: 'com.example.fixture', productId: 'subscription', listings,
      basePlans: [{ basePlanId: 'monthly', autoRenewing: { billingPeriodDuration: 'P1M' }, regionalConfigs }],
    });
    assert.deepEqual(subscription.basePlans[0].regionalConfigs.map(region => region.price), expected);
    const oneTime = await call('google_create_one_time_product', {
      packageName: 'com.example.fixture', productId: 'one-time', listings,
      purchaseOptions: [{ purchaseOptionId: 'buy', buy: {}, regionalConfigs }],
    });
    assert.deepEqual(oneTime.purchaseOptions[0].regionalPricingAndAvailabilityConfigs.map(region => region.price), expected);
  } catch (error) {
    throw new Error(`${error.message}\n${stderr}`, { cause: error });
  } finally {
    await client.close();
    await transport.close();
  }
});

test('ビルド済みstdio: Appleの応答からJSON:APIの不要なlinksだけを除く', { timeout: 30_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', preload('./fixtures/apple-compact.mjs'),
      fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
    env: { APP_PUBLISH_MCP_LANGUAGE: 'en', APPLE_KEY_ID: 'fixture', APPLE_ISSUER_ID: 'fixture', APPLE_P8_PATH: 'unused-fixture-key' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'compact-regression', version: '1.0.0' });
  let stderr = '';
  transport.stderr?.on('data', data => { stderr += data; });
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: 'apple_list_builds', arguments: { appId: 'app' } });
    const text = result.content.map(item => item.text ?? '').join('\n');
    assert.notEqual(result.isError, true, `${text}\n${stderr}`);
    assert.deepEqual(JSON.parse(text), {
      data: [{
        type: 'builds', id: 'build-1', attributes: { version: '7' },
        relationships: { app: { data: { type: 'apps', id: 'app' } } },
      }],
      links: { self: 'https://example.invalid/builds', next: 'https://example.invalid/builds?cursor=abc' },
      meta: { paging: { total: 9, limit: 1 } },
    });
  } catch (error) {
    throw new Error(`${error.message}\n${stderr}`, { cause: error });
  } finally {
    await client.close();
    await transport.close();
  }
});

test('ビルド済みstdio: 審査用アカウントのパスワードを会話へ出さない', { timeout: 30_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', preload('./fixtures/apple-redact.mjs'),
      fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
    env: { APP_PUBLISH_MCP_LANGUAGE: 'en', APPLE_KEY_ID: 'fixture', APPLE_ISSUER_ID: 'fixture', APPLE_P8_PATH: 'unused-fixture-key' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'redact-regression', version: '1.0.0' });
  let stderr = '';
  transport.stderr?.on('data', data => { stderr += data; });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(item => item.name);
    assert.ok(names.includes('apple_get_review_detail') && names.includes('apple_list_review_submissions'));
    for (const [name, args] of [
      ['apple_get_review_detail', { versionId: 'v' }],
      ['apple_update_review_detail', { versionId: 'v', demoAccountPassword: 'fixture-secret-value' }],
    ]) {
      const result = await client.callTool({ name, arguments: args });
      const text = result.content.map(item => item.text ?? '').join('\n');
      assert.notEqual(result.isError, true, `${text}\n${stderr}`);
      assert.equal(text.includes('fixture-secret-value'), false, name);
      assert.equal(JSON.parse(text).data.attributes.demoAccountPassword, '<redacted>');
    }
  } catch (error) {
    throw new Error(`${error.message}\n${stderr}`, { cause: error });
  } finally {
    await client.close();
    await transport.close();
  }
});

test('ビルド済みstdio: MCP経由でもGoogleツールの相互制約を検証する', { timeout: 30_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', preload('./fixtures/apple-redact.mjs'),
      fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
    env: {
      APP_PUBLISH_MCP_LANGUAGE: 'en', APPLE_KEY_ID: 'fixture', APPLE_ISSUER_ID: 'fixture', APPLE_P8_PATH: 'unused-fixture-key',
      GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture', GOOGLE_REFRESH_TOKEN: 'fixture',
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'schema-refine-regression', version: '1.0.0' });
  let stderr = '';
  transport.stderr?.on('data', data => { stderr += data; });
  const textOf = result => result.content.map(item => item.text ?? '').join('\n');
  try {
    await client.connect(transport);
    const release = { packageName: 'com.example.fixture', editId: 'edit', track: 'production', versionCodes: ['1'] };
    const enroll = {
      packageName: 'com.example.fixture', editId: 'edit',
      cloudKmsKeyVersionResource: 'projects/p/locations/l/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1',
      confirmSelfHostedKms: true,
    };
    // 各項目は有効で、オブジェクト全体の相互制約（superRefine）だけに違反する呼び出し。
    // shape だけを登録するとこの検証が落ち、ハンドラーまで届いてしまう。
    for (const [name, args, message] of [
      ['google_create_release', { ...release, status: 'inProgress' }, /userFraction is required/],
      ['google_create_release', { ...release, status: 'draft', userFraction: 0.1 }, /userFraction cannot be set/],
      ['google_promote_release', { packageName: 'com.example.fixture', editId: 'edit', fromTrack: 'beta', toTrack: 'beta' }, /toTrack must differ/],
      ['google_enroll_app_signing', { ...enroll, enrollmentType: 'new' }, /pemCertificatePath is required/],
      ['google_enroll_app_signing', { ...enroll, enrollmentType: 'existing', pemCertificatePath: 'cert.pem' }, /pemCertificatePath/],
    ]) {
      const result = await client.callTool({ name, arguments: args });
      const text = textOf(result);
      assert.equal(result.isError, true, name);
      assert.match(text, /Input validation error/, `${name}: ${text}`);
      assert.match(text, message, `${name}: ${text}`);
    }
    // 制約を満たす呼び出しは検証を通り、ハンドラー（Google 通信は遮断されて例外）まで届く。
    const valid = await client.callTool({ name: 'google_create_release', arguments: { ...release, status: 'completed' } });
    const validText = textOf(valid);
    assert.doesNotMatch(validText, /Input validation error/);
    assert.match(validText, /^Error: /, validText);
  } catch (error) {
    throw new Error(`${error.message}\n${stderr}`, { cause: error });
  } finally {
    await client.close();
    await transport.close();
  }
});
