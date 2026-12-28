import {
  chmodSync,
  existsSync,
  mkdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import * as core from '@actions/core';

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

  return decoded;
}

export function restoreClaspAuth(): void {
  try {
    // .clasprc.json の復元
    const clasprcJson = core.getInput('clasprc_json', { required: true });
    const clasprcPath = join(homedir(), '.clasprc.json');
    const clasprcDecoded = decodeBase64Json(clasprcJson, 'clasprc_json');
    writeFileSync(clasprcPath, clasprcDecoded, 'utf8');
    chmodSync(clasprcPath, 0o600);
    core.info(`✅ Restored .clasprc.json to ${clasprcPath}`);

    // 復元したパスを state に保存（post アクションで削除するため）
    core.saveState('clasprc_path', clasprcPath);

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
      mkdirSync(dirname(claspJsonPath), { recursive: true });
      writeFileSync(claspJsonPath, claspJsonDecoded, 'utf8');
      chmodSync(claspJsonPath, 0o600);
      core.info(`✅ Restored ${claspJsonRelPath} to ${claspJsonPath}`);

      core.saveState('clasp_json_path', claspJsonPath);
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
