import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  checkRepoAccess,
  deleteSecrets,
  isClaspSecretName,
  uploadSecrets,
} from '../src/uploadSecrets';
import { validateSecretName } from '../src/utils';

vi.mock('node:child_process', () => ({
  spawnSync: vi.fn(),
}));
vi.mock('node:fs');

describe('uploadSecrets', () => {
  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  // spawnSync の戻り値を簡単に作成するヘルパー
  const mockSpawn = ({
    stdout = '',
    stderr = '',
    status = 0,
    error = null as Error | null,
  } = {}) => {
    vi.mocked(spawnSync).mockReturnValue({
      stdout,
      stderr,
      status,
      error,
      pid: 123,
      signal: null,
      output: [stdout, stderr, null],
    } as any);
  };

  describe('checkRepoAccess', () => {
    test('should return exists: true and canPush: true when repo exists and user has push access', () => {
      // 成功時のレスポンスをモック
      mockSpawn({
        stdout: JSON.stringify({ permissions: { push: true } }),
        status: 0,
      });

      const result = checkRepoAccess('owner/repo');

      // 引数が配列で渡されているかチェック
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['api', 'repos/owner/repo'],
        expect.objectContaining({ encoding: 'utf-8' }),
      );
      expect(result).toEqual({ exists: true, canPush: true });
    });

    test('should return exists: true and canPush: false when repo exists and user does not have push access', () => {
      mockSpawn({
        stdout: JSON.stringify({ permissions: { push: false } }),
        status: 0,
      });

      const result = checkRepoAccess('owner/repo');

      expect(result).toEqual({ exists: true, canPush: false });
    });

    test('should return exists: false when repo not found (404)', () => {
      // gh コマンドがエラー終了(status: 1)し、stderrに404を含む場合
      mockSpawn({
        status: 1,
        stderr: 'Not Found',
      });

      const result = checkRepoAccess('owner/repo');

      expect(result).toEqual({
        exists: false,
        canPush: false,
        error: 'Repository not found',
      });
    });

    test('should return error when gh command is missing', () => {
      // spawnSync自体がエラーを投げる（コマンドが見つからない場合など）
      vi.mocked(spawnSync).mockReturnValue({
        error: { code: 'ENOENT' } as any,
        status: null,
      } as any);

      const result = checkRepoAccess('owner/repo');

      expect(result.error).toBe('gh command missing');
    });
  });

  describe('uploadSecrets', () => {
    test('should upload .clasprc.json and .clasp.json when both exist', () => {
      const clasprcData = {
        token: {
          access_token: 'token',
          expiry_date: 123456,
        },
      };
      const claspJsonData = {
        scriptId: 'test-script-id',
        rootDir: './src',
      };

      // 両ファイルとも存在する
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(clasprcData))
        .mockReturnValueOnce(JSON.stringify(claspJsonData));

      // gh secret set の成功をモック
      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo');

      // .clasprc.json と .clasp.json の両方がアップロードされる
      expect(spawnSync).toHaveBeenCalledTimes(2);
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'set', 'CLASPRC_JSON', '-R', 'owner/repo'],
        expect.objectContaining({
          input: expect.any(String),
        }),
      );
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'set', 'CLASP_JSON', '-R', 'owner/repo'],
        expect.objectContaining({
          input: expect.any(String),
        }),
      );
    });

    test('should upload only .clasprc.json when .clasp.json does not exist', () => {
      const clasprcData = {
        token: {
          access_token: 'token',
          expiry_date: 123456,
        },
      };

      // .clasprc.json は存在するが .clasp.json は存在しない
      vi.mocked(fs.existsSync)
        .mockReturnValueOnce(true) // .clasprc.json
        .mockReturnValueOnce(false); // .clasp.json
      vi.mocked(fs.readFileSync).mockReturnValue(JSON.stringify(clasprcData));

      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo');

      // .clasprc.json のみアップロードされる
      expect(spawnSync).toHaveBeenCalledTimes(1);
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'set', 'CLASPRC_JSON', '-R', 'owner/repo'],
        expect.objectContaining({
          input: expect.any(String),
        }),
      );
    });

    test('should exit if .clasprc.json does not exist', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() => uploadSecrets('owner/repo')).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    test('should use custom projectDir for .clasp.json', () => {
      const clasprcData = { token: { access_token: 'token' } };
      const claspJsonData = { scriptId: 'custom-id' };

      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(clasprcData))
        .mockReturnValueOnce(JSON.stringify(claspJsonData));

      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo', { projectDir: '/custom/project' });

      expect(spawnSync).toHaveBeenCalledTimes(2);
      // .clasp.json のパスが custom projectDir 配下であることを確認
      expect(fs.existsSync).toHaveBeenCalledWith(
        path.join('/custom/project', '.clasp.json'),
      );
    });

    test('should upload custom claspFile with custom secretName', () => {
      const clasprcData = { token: { access_token: 'token' } };
      const claspJsonData = { scriptId: 'prod-id' };

      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(clasprcData))
        .mockReturnValueOnce(JSON.stringify(claspJsonData));

      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo', {
        projectDir: '/custom/project',
        claspFile: '.clasp-prod.json',
        secretName: 'CLASP_JSON_PROD',
      });

      expect(fs.existsSync).toHaveBeenCalledWith(
        path.join('/custom/project', '.clasp-prod.json'),
      );
      expect(spawnSync).toHaveBeenCalledTimes(2);
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'set', 'CLASPRC_JSON', '-R', 'owner/repo'],
        expect.objectContaining({ input: expect.any(String) }),
      );
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'set', 'CLASP_JSON_PROD', '-R', 'owner/repo'],
        expect.objectContaining({ input: expect.any(String) }),
      );
    });

    test('should pass --env option to gh secret set when env is provided', () => {
      const clasprcData = { token: { access_token: 'token' } };
      const claspJsonData = { scriptId: 'dev-id' };

      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(clasprcData))
        .mockReturnValueOnce(JSON.stringify(claspJsonData));

      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo', {
        claspFile: '.clasp-dev.json',
        env: 'dev',
      });

      expect(spawnSync).toHaveBeenCalledTimes(2);
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'set', 'CLASPRC_JSON', '-R', 'owner/repo', '--env', 'dev'],
        expect.objectContaining({ input: expect.any(String) }),
      );
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'set', 'CLASP_JSON', '-R', 'owner/repo', '--env', 'dev'],
        expect.objectContaining({ input: expect.any(String) }),
      );
    });

    test('should exit with code 1 when secretName is invalid', () => {
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() =>
        uploadSecrets('owner/repo', { secretName: 'INVALID-NAME' }),
      ).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    test('should exit with code 1 when secretName collides with CLASPRC_JSON (case-insensitive)', () => {
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      for (const reserved of ['CLASPRC_JSON', 'clasprc_json', 'Clasprc_Json']) {
        expect(() =>
          uploadSecrets('owner/repo', { secretName: reserved }),
        ).toThrow('process.exit called');
      }
      expect(mockExit).toHaveBeenCalledTimes(3);
      expect(mockExit).toHaveBeenCalledWith(1);
      expect(spawnSync).not.toHaveBeenCalled();
    });

    test('should exit with code 1 when .clasprc.json has invalid JSON', () => {
      vi.mocked(fs.existsSync)
        .mockReturnValueOnce(true) // .clasprc.json
        .mockReturnValueOnce(false); // .clasp.json
      vi.mocked(fs.readFileSync).mockReturnValueOnce('{ broken clasprc json');
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() => uploadSecrets('owner/repo')).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);
      expect(spawnSync).not.toHaveBeenCalled();
    });

    test('should exit with code 1 before uploading CLASPRC_JSON when claspFile has invalid JSON', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify({ token: { access_token: 't' } }))
        .mockReturnValueOnce('{ invalid json');
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() =>
        uploadSecrets('owner/repo', { claspFile: '.clasp-broken.json' }),
      ).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);
      expect(spawnSync).not.toHaveBeenCalled();
    });

    test('should exit with code 1 when explicit claspFile does not exist', () => {
      vi.mocked(fs.existsSync)
        .mockReturnValueOnce(true) // .clasprc.json
        .mockReturnValueOnce(false); // .clasp-typo.json
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() =>
        uploadSecrets('owner/repo', { claspFile: '.clasp-typo.json' }),
      ).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);
      expect(spawnSync).not.toHaveBeenCalled();
    });
  });

  describe('deleteSecrets', () => {
    test('should delete all clasp secrets', () => {
      mockSpawn({ status: 0 });

      deleteSecrets('owner/repo');

      // CLASPRC_JSON と CLASP_JSON の両方が削除される
      expect(spawnSync).toHaveBeenCalledTimes(2);
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'delete', 'CLASPRC_JSON', '-R', 'owner/repo'],
        expect.anything(),
      );
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'delete', 'CLASP_JSON', '-R', 'owner/repo'],
        expect.anything(),
      );
    });

    test('should warn if deleting a secret fails', () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});

      // 削除失敗をモック
      mockSpawn({
        status: 1,
        stderr: 'secret not found',
      });

      deleteSecrets('owner/repo');

      expect(consoleWarnSpy).toHaveBeenCalledWith(
        '❌ Failed to delete CLASPRC_JSON from GitHub Secrets (may not exist)',
      );
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        '❌ Failed to delete CLASP_JSON from GitHub Secrets (may not exist)',
      );
    });

    test('should delete only custom secretName when specified (keeping CLASPRC_JSON)', () => {
      mockSpawn({ status: 0 });

      deleteSecrets('owner/repo', { secretName: 'CLASP_JSON_DEV' });

      expect(spawnSync).toHaveBeenCalledTimes(1);
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'delete', 'CLASP_JSON_DEV', '-R', 'owner/repo'],
        expect.anything(),
      );
    });

    test('should exit with code 1 when secretName is reserved CLASPRC_JSON (case-insensitive)', () => {
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      for (const reserved of ['CLASPRC_JSON', 'clasprc_json', 'Clasprc_Json']) {
        expect(() =>
          deleteSecrets('owner/repo', { secretName: reserved }),
        ).toThrow('process.exit called');
      }
      expect(mockExit).toHaveBeenCalledTimes(3);
      expect(mockExit).toHaveBeenCalledWith(1);
      expect(spawnSync).not.toHaveBeenCalled();
    });

    test('should pass --env option to gh secret delete', () => {
      mockSpawn({ status: 0 });

      deleteSecrets('owner/repo', { env: 'prod' });

      expect(spawnSync).toHaveBeenCalledTimes(2);
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        [
          'secret',
          'delete',
          'CLASPRC_JSON',
          '-R',
          'owner/repo',
          '--env',
          'prod',
        ],
        expect.anything(),
      );
      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['secret', 'delete', 'CLASP_JSON', '-R', 'owner/repo', '--env', 'prod'],
        expect.anything(),
      );
    });
  });

  describe('secret name helpers', () => {
    test('isClaspSecretName matches CLASPRC_JSON, CLASP_JSON, and CLASP_JSON_*', () => {
      expect(isClaspSecretName('CLASPRC_JSON')).toBe(true);
      expect(isClaspSecretName('CLASP_JSON')).toBe(true);
      expect(isClaspSecretName('CLASP_JSON_DEV')).toBe(true);
      expect(isClaspSecretName('CLASP_JSON_PROD')).toBe(true);
      expect(isClaspSecretName('OTHER_SECRET')).toBe(false);
    });

    test('validateSecretName enforces GitHub secret naming rules', () => {
      expect(validateSecretName('CLASP_JSON_PROD')).toBe(true);
      expect(validateSecretName('_PRIVATE_KEY')).toBe(true);
      expect(validateSecretName('1INVALID')).toBe(false);
      expect(validateSecretName('CLASP-JSON')).toBe(false);
      expect(validateSecretName('')).toBe(false);
    });
  });

  describe('path construction', () => {
    // 環境変数のバックアップとリストア
    const ENV_BACKUP = { ...process.env };
    const PLATFORM_BACKUP = process.platform;

    afterEach(() => {
      process.env = { ...ENV_BACKUP };
      Object.defineProperty(process, 'platform', {
        value: PLATFORM_BACKUP,
      });
    });

    test('should use HOME on linux', () => {
      Object.defineProperty(process, 'platform', { value: 'linux' });
      process.env.HOME = '/fake/home';

      vi.spyOn(fs, 'existsSync').mockReturnValue(false);
      vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit');
      });

      expect(() => uploadSecrets('owner/repo')).toThrow();

      // getClasprcPath -> utils.ts 経由でパスが生成されているか確認
      expect(fs.existsSync).toHaveBeenCalledWith(
        path.join('/fake/home', '.clasprc.json'),
      );
    });

    test('should use USERPROFILE on windows', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' });
      process.env.USERPROFILE = 'C:\\Users\\fake';

      vi.spyOn(fs, 'existsSync').mockReturnValue(false);
      vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit');
      });

      expect(() => uploadSecrets('owner/repo')).toThrow();

      expect(fs.existsSync).toHaveBeenCalledWith(
        path.join('C:\\Users\\fake', '.clasprc.json'),
      );
    });
  });
});
