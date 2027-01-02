import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import * as core from '@actions/core';

const SENSITIVE_FIELD_NAMES = new Set([
  'access_token',
  'refresh_token',
  'client_secret',
  'clientSecret',
  'id_token',
]);

function collectSensitiveValues(value: unknown, secrets: Set<string>): void {
  if (typeof value !== 'object' || value === null) {
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectSensitiveValues(item, secrets);
    }
    return;
  }

  for (const [key, entryValue] of Object.entries(value)) {
    if (
      SENSITIVE_FIELD_NAMES.has(key) &&
      typeof entryValue === 'string' &&
      entryValue.length > 0
    ) {
      secrets.add(entryValue);
    } else if (typeof entryValue === 'object' && entryValue !== null) {
      collectSensitiveValues(entryValue, secrets);
    }
  }
}

function maskDecodedJsonSecrets(parsed: Record<string, unknown>): void {
  const secrets = new Set<string>();
  // Actions runner は複数行の add-mask を行単位でも登録するため、1行正規化 JSON のみを登録する
  const normalizedJson = JSON.stringify(parsed);
  if (normalizedJson.length > 0) {
    secrets.add(normalizedJson);
  }
  collectSensitiveValues(parsed, secrets);
  for (const secret of secrets) {
    core.setSecret(secret);
  }
}

function assertDirectoryWithinWorkspace(
  workspaceRealPath: string,
  dirRealPath: string,
  claspJsonRelPath: string,
): void {
  const rel = relative(workspaceRealPath, dirRealPath);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(
      `clasp_json_path must resolve inside the workspace: "${claspJsonRelPath}"`,
    );
  }
}

function findNearestExistingAncestor(dirPath: string): string {
  let current = dirPath;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return current;
}

function ensureSafeParentDirectory(
  workspace: string,
  targetFilePath: string,
  claspJsonRelPath: string,
): void {
  const workspaceRealPath = realpathSync(resolve(workspace));
  const targetDir = dirname(targetFilePath);

  // mkdirSync 前に既存の最深祖先ディレクトリの実体パスを検証（シンボリックリンク経由の外部ディレクトリ作成を防止）
  const existingAncestor = findNearestExistingAncestor(targetDir);
  const existingAncestorRealPath = realpathSync(existingAncestor);
  assertDirectoryWithinWorkspace(
    workspaceRealPath,
    existingAncestorRealPath,
    claspJsonRelPath,
  );

  mkdirSync(targetDir, { recursive: true });

  // mkdirSync 後にも親ディレクトリの実体パスを再検証
  const targetDirRealPath = realpathSync(targetDir);
  assertDirectoryWithinWorkspace(
    workspaceRealPath,
    targetDirRealPath,
    claspJsonRelPath,
  );
}

function assertSafeTargetFile(filePath: string): { existed: boolean } {
  try {
    const stat = lstatSync(filePath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to write to symbolic link: "${filePath}"`);
    }
    if (stat.isDirectory()) {
      throw new Error(`Refusing to overwrite directory: "${filePath}"`);
    }
    return { existed: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { existed: false };
    }
    throw error;
  }
}

function writeSecretFile(
  filePath: string,
  stateKey: string,
  content: string,
): void {
  const { existed } = assertSafeTargetFile(filePath);
  if (existed) {
    // 既存ファイルを切り詰めずに書き込み専用で開き、書き込み権限を確認できてから state 登録・全量更新する
    const fd = openSync(filePath, constants.O_WRONLY);
    try {
      core.warning(
        `Existing file found at ${filePath}. It will be overwritten and removed during post cleanup.`,
      );
      core.saveState(stateKey, filePath);
      ftruncateSync(fd, 0);
      writeFileSync(fd, content, 'utf8');
    } finally {
      closeSync(fd);
    }
    chmodSync(filePath, 0o600);
    return;
  }

  // 新規作成の途中失敗時にも post クリーンアップが動作するよう先行登録する
  core.saveState(stateKey, filePath);
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  chmodSync(filePath, 0o600);
}

export function resolveSafeClaspJsonPath(
  workspace: string,
  claspJsonRelPath: string,
): string {
  const trimmed = claspJsonRelPath.trim();
  if (!trimmed) {
    throw new Error('clasp_json_path must not be empty');
  }
  if (isAbsolute(trimmed)) {
    throw new Error(
      `clasp_json_path must be a relative path within the workspace: "${claspJsonRelPath}"`,
    );
  }

  const workspaceRoot = resolve(workspace);
  const resolvedTarget = resolve(workspaceRoot, trimmed);
  const rel = relative(workspaceRoot, resolvedTarget);

  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(
      `clasp_json_path must resolve inside the workspace: "${claspJsonRelPath}"`,
    );
  }

  return resolvedTarget;
}

const BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function decodeBase64Json(input: string, inputName: string): string {
  const normalized = input.replace(/\s+/g, '');
  if (!normalized || !BASE64_PATTERN.test(normalized)) {
    throw new Error(`Invalid Base64 format in "${inputName}"`);
  }

  const decoded = Buffer.from(normalized, 'base64').toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    throw new Error(`Decoded "${inputName}" is not valid JSON`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Decoded "${inputName}" must be a JSON object`);
  }

  maskDecodedJsonSecrets(parsed as Record<string, unknown>);

  return decoded;
}

export function restoreClaspAuth(): void {
  try {
    // .clasprc.json の復元
    const clasprcJson = core.getInput('clasprc_json', { required: true });
    const clasprcPath = join(homedir(), '.clasprc.json');
    const clasprcDecoded = decodeBase64Json(clasprcJson, 'clasprc_json');
    writeSecretFile(clasprcPath, 'clasprc_path', clasprcDecoded);
    core.info(`✅ Restored .clasprc.json to ${clasprcPath}`);

    // .clasp.json の復元（optional）
    const claspJson = core.getInput('clasp_json');
    if (claspJson) {
      const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
      const claspJsonRelPath =
        core.getInput('clasp_json_path') || '.clasp.json';
      const claspJsonPath = resolveSafeClaspJsonPath(
        workspace,
        claspJsonRelPath,
      );
      const claspJsonDecoded = decodeBase64Json(claspJson, 'clasp_json');
      ensureSafeParentDirectory(workspace, claspJsonPath, claspJsonRelPath);
      writeSecretFile(claspJsonPath, 'clasp_json_path', claspJsonDecoded);
      core.info(`✅ Restored ${claspJsonRelPath} to ${claspJsonPath}`);
    }
  } catch (error) {
    if (error instanceof Error) {
      core.setFailed(error.message);
    } else {
      core.setFailed(String(error));
    }
  }
}

function removeFileIfExists(filePath: string): void {
  if (!filePath || !existsSync(filePath)) {
    return;
  }
  try {
    unlinkSync(filePath);
    core.info(`🗑️ Cleaned up ${filePath}`);
  } catch (error) {
    // post アクションでの失敗はワークフロー全体を失敗にしない
    if (error instanceof Error) {
      core.warning(`Failed to clean up ${filePath}: ${error.message}`);
    }
  }
}

export function cleanupClaspAuth(): void {
  removeFileIfExists(core.getState('clasprc_path'));
  removeFileIfExists(core.getState('clasp_json_path'));
}
