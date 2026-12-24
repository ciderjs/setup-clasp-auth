import {
  chmodSync,
  existsSync,
  mkdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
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

  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(
      `clasp_json_path must resolve inside the workspace: "${claspJsonRelPath}"`,
    );
  }

  return resolvedTarget;
}

export function restoreClaspAuth(): void {
  try {
    // .clasprc.json の復元
    const clasprcJson = core.getInput('clasprc_json', { required: true });
    const clasprcPath = join(homedir(), '.clasprc.json');
    const clasprcDecoded = Buffer.from(clasprcJson, 'base64').toString('utf8');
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
      const claspJsonDecoded = Buffer.from(claspJson, 'base64').toString(
        'utf8',
      );
      mkdirSync(dirname(claspJsonPath), { recursive: true });
      writeFileSync(claspJsonPath, claspJsonDecoded, 'utf8');
      chmodSync(claspJsonPath, 0o600);
      core.info(`✅ Restored ${claspJsonRelPath} to ${claspJsonPath}`);

      core.saveState('clasp_json_path', claspJsonPath);
    }
  } catch (error) {
    if (error instanceof Error) {
      core.setFailed(error.message);
    }
  }
}

export function cleanupClaspAuth(): void {
  try {
    const clasprcPath = core.getState('clasprc_path');
    if (clasprcPath && existsSync(clasprcPath)) {
      unlinkSync(clasprcPath);
      core.info(`🗑️ Cleaned up ${clasprcPath}`);
    }

    const claspJsonPath = core.getState('clasp_json_path');
    if (claspJsonPath && existsSync(claspJsonPath)) {
      unlinkSync(claspJsonPath);
      core.info(`🗑️ Cleaned up ${claspJsonPath}`);
    }
  } catch (error) {
    // post アクションでの失敗はワークフロー全体を失敗にしない
    if (error instanceof Error) {
      core.warning(`Failed to clean up: ${error.message}`);
    }
  }
}
