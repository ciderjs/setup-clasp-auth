import { existsSync, readFileSync } from 'node:fs';
import {
  getClaspJsonPath,
  getClasprcPath,
  runGhCommand,
  validateRepoFormat,
  validateSecretName,
} from './utils';
import { validateClaspConfig, validateClaspProjectConfig } from './validation';

export function checkRepoAccess(repo: string): {
  exists: boolean;
  canPush: boolean;
  error?: string;
} {
  if (!validateRepoFormat(repo)) {
    return {
      exists: false,
      canPush: false,
      error: 'Invalid repository format',
    };
  }

  try {
    // リポジトリ情報を取得
    const output = runGhCommand(['api', `repos/${repo}`]);
    const data = JSON.parse(output);

    // push 権限の有無を確認
    const canPush = data.permissions?.push === true;
    return { exists: true, canPush };
  } catch (error) {
    // エラー理由を判別
    const message = error instanceof Error ? error.message : '';
    if (message.includes('GitHub CLI (gh) not found')) {
      return { exists: false, canPush: false, error: 'gh command missing' };
    }
    if (message.includes('404') || message.includes('Not Found')) {
      return { exists: false, canPush: false, error: 'Repository not found' };
    }
    if (message.includes('403') || message.includes('Permission denied')) {
      return { exists: true, canPush: false, error: 'Permission denied' };
    }
    // gh コマンド自体がない場合などのハンドリング
    if (message.includes('not found')) {
      return { exists: false, canPush: false, error: 'gh command missing' };
    }
    return { exists: false, canPush: false, error: message };
  }
}

export function validateRepoAccess(repo: string): boolean {
  const { exists, canPush, error } = checkRepoAccess(repo);
  if (error === 'Invalid repository format') {
    console.error(
      `❌ リポジトリ名の形式が不正です: "${repo}"（"owner/repo" 形式で指定してください）。`,
    );
    return false;
  }
  if (error === 'gh command missing') {
    console.error(
      '❌ GitHub CLI (gh) が見つかりません。https://cli.github.com/ からインストールしてください。',
    );
    return false;
  }
  if (!exists) {
    if (error && error !== 'Repository not found') {
      console.error(`❌ リポジトリ "${repo}" の確認に失敗しました: ${error}`);
    } else {
      console.error(`❌ リポジトリ "${repo}" は存在しません。`);
    }
    return false;
  }
  if (!canPush) {
    console.error(`❌ リポジトリ "${repo}" に対する編集権限がありません。`);
    return false;
  }
  return true;
}

export const SECRET_KEY = 'CLASPRC_JSON';
export const CLASP_JSON_SECRET_KEY = 'CLASP_JSON';

export interface UploadOptions {
  projectDir?: string | undefined;
  claspFile?: string | undefined;
  secretName?: string | undefined;
  env?: string | undefined;
}

export interface DeleteOptions {
  secretName?: string | undefined;
  env?: string | undefined;
}

export function isClaspSecretName(name: string): boolean {
  return (
    name === SECRET_KEY ||
    name === CLASP_JSON_SECRET_KEY ||
    name.startsWith(`${CLASP_JSON_SECRET_KEY}_`)
  );
}

/**
 * ~/.clasprc.json を読み込み、JSON文字列として GitHub Secrets に登録する
 * .clasp.json（または claspFile で指定されたファイル）が存在する場合、
 * CLASP_JSON（または secretName で指定された名前）として登録する
 */
export function uploadSecrets(repo: string, options?: UploadOptions): void {
  if (!validateRepoFormat(repo)) {
    console.error(
      `❌ Invalid repository format: "${repo}". Expected "owner/repo".`,
    );
    process.exit(1);
  }

  const claspSecretKey = options?.secretName || CLASP_JSON_SECRET_KEY;
  if (!validateSecretName(claspSecretKey)) {
    console.error(
      `❌ Invalid secret name: "${claspSecretKey}". Secret names may only contain alphanumeric characters and underscores, and cannot start with a number.`,
    );
    process.exit(1);
  }
  if (claspSecretKey.toUpperCase() === SECRET_KEY) {
    console.error(
      `❌ Secret name "${SECRET_KEY}" is reserved for .clasprc.json and cannot be used for clasp project config.`,
    );
    process.exit(1);
  }

  const clasprcPath = getClasprcPath();

  if (!existsSync(clasprcPath)) {
    console.error('No .clasprc.json found. Run `clasp login` first.');
    process.exit(1);
  }

  const claspFileName = options?.claspFile || '.clasp.json';
  const claspJsonPath = getClaspJsonPath(
    options?.projectDir,
    options?.claspFile,
  );
  const claspJsonExists = existsSync(claspJsonPath);
  if (options?.claspFile && !claspJsonExists) {
    console.error(
      `❌ Specified clasp file not found: ${claspFileName}. Aborting upload.`,
    );
    process.exit(1);
  }

  const envArgs = options?.env ? ['--env', options.env] : [];
  const envSuffix = options?.env ? ` [env: ${options.env}]` : '';

  // .clasprc.json の読み込み・構文/スキーマ検証・エンコード
  // 再JSON化することでフラット化
  let rawClasprc: string;
  let parsedClasprc: unknown;
  try {
    rawClasprc = readFileSync(clasprcPath, 'utf8').trim();
    parsedClasprc = JSON.parse(rawClasprc);
  } catch (e) {
    console.error('❌ Invalid JSON in .clasprc.json. Aborting upload.');
    if (e instanceof Error) console.error(e.message);
    process.exit(1);
  }

  if (!validateClaspConfig(rawClasprc)) {
    console.error('❌ Invalid .clasprc.json format. Aborting upload.');
    process.exit(1);
  }
  const encoded = Buffer.from(JSON.stringify(parsedClasprc), 'utf8').toString(
    'base64',
  );

  // .clasp.json が存在する場合はアップロード前に読み込み・JSON/スキーマ検証を行う
  let claspJsonEncoded: string | undefined;
  if (claspJsonExists) {
    let rawClaspJson: string;
    let parsedClaspJson: unknown;
    try {
      rawClaspJson = readFileSync(claspJsonPath, 'utf8').trim();
      parsedClaspJson = JSON.parse(rawClaspJson);
    } catch (e) {
      console.error(`❌ Invalid JSON in ${claspFileName}. Aborting upload.`);
      if (e instanceof Error) console.error(e.message);
      process.exit(1);
    }

    if (!validateClaspProjectConfig(rawClaspJson)) {
      console.error(
        `❌ Invalid ${claspFileName} format (scriptId is required). Aborting upload.`,
      );
      process.exit(1);
    }
    claspJsonEncoded = Buffer.from(
      JSON.stringify(parsedClaspJson),
      'utf8',
    ).toString('base64');
  }

  // .clasprc.json のアップロード
  try {
    runGhCommand(
      ['secret', 'set', SECRET_KEY, '-R', repo, ...envArgs],
      encoded,
    );

    console.log(
      `✅ Uploaded .clasprc.json to GitHub Secrets (${SECRET_KEY})${envSuffix}`,
    );
  } catch (e) {
    console.error('❌ Failed to upload .clasprc.json to GitHub Secrets');
    if (e instanceof Error) console.error(e.message);
    process.exit(1);
  }

  // .clasp.json のアップロード
  if (claspJsonEncoded !== undefined) {
    try {
      runGhCommand(
        ['secret', 'set', claspSecretKey, '-R', repo, ...envArgs],
        claspJsonEncoded,
      );

      console.log(
        `✅ Uploaded ${claspFileName} to GitHub Secrets (${claspSecretKey})${envSuffix}`,
      );
    } catch (e) {
      console.error(`❌ Failed to upload ${claspFileName} to GitHub Secrets`);
      if (e instanceof Error) console.error(e.message);
      process.exit(1);
    }
  } else {
    console.log(
      `ℹ️  No ${claspFileName} found, skipping ${claspSecretKey} upload`,
    );
  }
}

function isSecretNotFoundError(error: unknown, secretName: string): boolean {
  const rawMessage = error instanceof Error ? error.message : String(error);
  if (rawMessage.includes('GitHub CLI (gh) not found')) {
    return false;
  }

  // Secret 名自体に含まれる単語（例: AUTHENTICATION, FORBIDDEN）による誤判定を防ぐ
  const sanitized = secretName
    ? rawMessage.split(secretName).join('')
    : rawMessage;

  // HTTP ステータスが明示されている場合は、404 のときだけ true を返す
  const httpStatusMatch = sanitized.match(/\bHTTP\s+(\d{3})\b/i);
  if (httpStatusMatch) {
    return httpStatusMatch[1] === '404';
  }

  // HTTP ステータスがない場合のメッセージ判定では URL 内のリポジトリ名（例: repo-404）等による誤判定を防ぐ
  const messageWithoutUrls = sanitized.replace(/https?:\/\/\S+/gi, '');

  if (
    /\b(401|403)\b/.test(messageWithoutUrls) ||
    /permission denied|forbidden|unauthorized|authentication/i.test(
      messageWithoutUrls,
    )
  ) {
    return false;
  }
  return (
    /\b404\b/.test(messageWithoutUrls) ||
    /\bnot found\b/i.test(messageWithoutUrls)
  );
}

function checkEnvironmentExists(repo: string, envName: string): boolean {
  try {
    runGhCommand([
      'api',
      `repos/${repo}/environments/${encodeURIComponent(envName)}`,
    ]);
    return true;
  } catch {
    return false;
  }
}

function deleteSingleSecret(
  secretName: string,
  repo: string,
  envArgs: string[],
  envSuffix: string,
  envName: string | undefined,
  verifyRepoAccessible: () => boolean,
  verifyEnvExists: () => boolean,
): boolean {
  try {
    runGhCommand(['secret', 'delete', secretName, '-R', repo, ...envArgs]);

    console.log(`🗑️ Deleted ${secretName} from GitHub Secrets${envSuffix}`);
    return true;
  } catch (error) {
    if (isSecretNotFoundError(error, secretName)) {
      if (!verifyRepoAccessible()) {
        return false;
      }
      if (envName && !verifyEnvExists()) {
        console.error(
          `❌ Environment "${envName}" was not found in repository "${repo}" (or is inaccessible).`,
        );
        return false;
      }
      console.warn(
        `⚠️ Secret ${secretName} not found in GitHub Secrets${envSuffix} (skipped)`,
      );
      return true;
    }

    console.error(
      `❌ Failed to delete ${secretName} from GitHub Secrets${envSuffix}`,
    );
    if (error instanceof Error) {
      console.error(error.message);
    }
    return false;
  }
}

/**
 * Secrets を削除する
 * secretName が明示指定された場合はその Secret のみを削除し、CLASPRC_JSON は保護する
 */
export function deleteSecrets(repo: string, options?: DeleteOptions): void {
  if (!validateRepoFormat(repo)) {
    console.error(
      `❌ Invalid repository format: "${repo}". Expected "owner/repo".`,
    );
    process.exit(1);
  }

  const envName = options?.env;
  const envArgs = envName ? ['--env', envName] : [];
  const envSuffix = envName ? ` [env: ${envName}]` : '';
  let repoAccessibleCache: boolean | undefined;
  const verifyRepoAccessible = (): boolean => {
    if (repoAccessibleCache === undefined) {
      repoAccessibleCache = validateRepoAccess(repo);
    }
    return repoAccessibleCache;
  };
  let envExistsCache: boolean | undefined;
  const verifyEnvExists = (): boolean => {
    if (envExistsCache === undefined) {
      envExistsCache = envName ? checkEnvironmentExists(repo, envName) : true;
    }
    return envExistsCache;
  };

  if (options?.secretName) {
    if (!validateSecretName(options.secretName)) {
      console.error(
        `❌ Invalid secret name: "${options.secretName}". Secret names may only contain alphanumeric characters and underscores, and cannot start with a number.`,
      );
      process.exit(1);
    }
    if (options.secretName.toUpperCase() === SECRET_KEY) {
      console.error(
        `❌ Secret name "${SECRET_KEY}" is reserved and cannot be deleted via --secret-name. Omit --secret-name to delete all clasp secrets.`,
      );
      process.exit(1);
    }

    const ok = deleteSingleSecret(
      options.secretName,
      repo,
      envArgs,
      envSuffix,
      envName,
      verifyRepoAccessible,
      verifyEnvExists,
    );
    if (!ok) {
      process.exit(1);
    }
    return;
  }

  const clasprcOk = deleteSingleSecret(
    SECRET_KEY,
    repo,
    envArgs,
    envSuffix,
    envName,
    verifyRepoAccessible,
    verifyEnvExists,
  );
  const claspJsonOk = deleteSingleSecret(
    CLASP_JSON_SECRET_KEY,
    repo,
    envArgs,
    envSuffix,
    envName,
    verifyRepoAccessible,
    verifyEnvExists,
  );

  if (!clasprcOk || !claspJsonOk) {
    process.exit(1);
  }
}
