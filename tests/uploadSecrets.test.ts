import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as pkgIndex from '../src/index';
import {
  checkRepoAccess,
  deleteSecrets,
  isClaspSecretName,
  uploadSecrets,
  validateRepoAccess,
} from '../src/uploadSecrets';
import {
  getClasprcPath,
  validateRepoFormat,
  validateSecretName,
} from '../src/utils';

vi.mock('node:child_process', () => ({
  spawnSync: vi.fn(),
}));
vi.mock('node:fs');

const VALID_CLASPRC_V3 = {
  tokens: {
    default: {
      type: 'authorized_user',
      client_id: 'client-id.apps.googleusercontent.com',
      client_secret: 'client-secret-value',
      refresh_token: '1//refresh-token',
    },
  },
};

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

  describe('library entry point (src/index.ts)', () => {
    test('exports public API without executing CLI side effects', () => {
      expect(typeof pkgIndex.checkRepoAccess).toBe('function');
      expect(typeof pkgIndex.validateRepoAccess).toBe('function');
      expect(typeof pkgIndex.uploadSecrets).toBe('function');
      expect(typeof pkgIndex.deleteSecrets).toBe('function');
      expect(typeof pkgIndex.validateClaspConfig).toBe('function');
      expect(typeof pkgIndex.validateClaspProjectConfig).toBe('function');
      expect(typeof pkgIndex.validateRepoFormat).toBe('function');
      expect(pkgIndex.SECRET_KEY).toBe('CLASPRC_JSON');
      expect(pkgIndex.CLASP_JSON_SECRET_KEY).toBe('CLASP_JSON');
    });
  });

  describe('validateRepoFormat', () => {
    test('accepts valid owner/repo strings', () => {
      expect(validateRepoFormat('owner/repo')).toBe(true);
      expect(validateRepoFormat('ciderjs/setup-clasp-auth')).toBe(true);
      expect(validateRepoFormat('my_org.1/my-repo_2.0')).toBe(true);
      expect(validateRepoFormat('owner/my..repo')).toBe(true);
    });

    test('rejects invalid repository formats', () => {
      expect(validateRepoFormat('')).toBe(false);
      expect(validateRepoFormat('owner-only')).toBe(false);
      expect(validateRepoFormat('owner/repo/extra')).toBe(false);
      expect(validateRepoFormat('../repo')).toBe(false);
      expect(validateRepoFormat('owner/..')).toBe(false);
      expect(validateRepoFormat('owner/repo?foo=bar')).toBe(false);
      expect(validateRepoFormat('owner/repo name')).toBe(false);
    });
  });

  describe('checkRepoAccess & validateRepoAccess', () => {
    test('should return exists: true and canPush: true when repo exists and user has push access', () => {
      mockSpawn({
        stdout: JSON.stringify({ permissions: { push: true } }),
        status: 0,
      });

      const result = checkRepoAccess('owner/repo');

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

    test('should reject invalid repo format without invoking gh', () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      const result = checkRepoAccess('../invalid/repo');
      expect(result).toEqual({
        exists: false,
        canPush: false,
        error: 'Invalid repository format',
      });
      expect(spawnSync).not.toHaveBeenCalled();

      expect(validateRepoAccess('../invalid/repo')).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('形式が不正'),
      );
    });

    test('should return exists: false when repo not found (404)', () => {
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

    test('should report gh missing error clearly instead of repository not found', () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      vi.mocked(spawnSync).mockReturnValue({
        error: { code: 'ENOENT' } as any,
        status: null,
      } as any);

      const result = checkRepoAccess('owner/repo');
      expect(result.error).toBe('gh command missing');

      expect(validateRepoAccess('owner/repo')).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('GitHub CLI (gh) が見つかりません'),
      );
    });
  });

  describe('uploadSecrets', () => {
    test('should upload .clasprc.json and .clasp.json when both exist', () => {
      const claspJsonData = {
        scriptId: 'test-script-id',
        rootDir: './src',
      };

      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(VALID_CLASPRC_V3))
        .mockReturnValueOnce(JSON.stringify(claspJsonData));

      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo');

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
      vi.mocked(fs.existsSync)
        .mockReturnValueOnce(true) // .clasprc.json
        .mockReturnValueOnce(false); // .clasp.json
      vi.mocked(fs.readFileSync).mockReturnValue(
        JSON.stringify(VALID_CLASPRC_V3),
      );

      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo');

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

    test('should exit with code 1 when repo format is invalid', () => {
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() => uploadSecrets('invalid-repo')).toThrow(
        'process.exit called',
      );
      expect(mockExit).toHaveBeenCalledWith(1);
      expect(spawnSync).not.toHaveBeenCalled();
    });

    test('should use custom projectDir for .clasp.json', () => {
      const claspJsonData = { scriptId: 'custom-id' };

      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(VALID_CLASPRC_V3))
        .mockReturnValueOnce(JSON.stringify(claspJsonData));

      mockSpawn({ status: 0 });

      uploadSecrets('owner/repo', { projectDir: '/custom/project' });

      expect(spawnSync).toHaveBeenCalledTimes(2);
      expect(fs.existsSync).toHaveBeenCalledWith(
        path.join('/custom/project', '.clasp.json'),
      );
    });

    test('should upload custom claspFile with custom secretName', () => {
      const claspJsonData = { scriptId: 'prod-id' };

      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(VALID_CLASPRC_V3))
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
      const claspJsonData = { scriptId: 'dev-id' };

      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(VALID_CLASPRC_V3))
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

    test('should exit with code 1 when .clasprc.json fails schema validation', () => {
      vi.mocked(fs.existsSync)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false);
      vi.mocked(fs.readFileSync).mockReturnValueOnce(
        JSON.stringify({ token: { access_token: 'only-access' } }),
      );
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
        .mockReturnValueOnce(JSON.stringify(VALID_CLASPRC_V3))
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

    test('should exit with code 1 before uploading CLASPRC_JSON when claspFile fails schema validation', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync)
        .mockReturnValueOnce(JSON.stringify(VALID_CLASPRC_V3))
        .mockReturnValueOnce(JSON.stringify({ rootDir: './dist' }));
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      expect(() =>
        uploadSecrets('owner/repo', { claspFile: '.clasp-no-id.json' }),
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

    test('should warn and succeed when secret does not exist (404 / not found)', () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
        const argList = (args ?? []) as string[];
        if (argList[0] === 'api' && argList[1] === 'repos/owner/repo') {
          return {
            stdout: JSON.stringify({ permissions: { push: true } }),
            stderr: '',
            status: 0,
            error: null,
            pid: 123,
            signal: null,
            output: ['', '', null],
          } as any;
        }
        return {
          stdout: '',
          stderr: 'HTTP 404: Not Found (secret not found)',
          status: 1,
          error: null,
          pid: 123,
          signal: null,
          output: ['', 'HTTP 404: Not Found (secret not found)', null],
        } as any;
      });

      deleteSecrets('owner/repo');

      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('CLASPRC_JSON'),
      );
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('CLASP_JSON'),
      );
      expect(mockExit).not.toHaveBeenCalled();
    });

    test('should exit with code 1 when repository does not exist on 404 response', () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      mockSpawn({
        status: 1,
        stderr: 'HTTP 404: Not Found',
      });

      expect(() =>
        deleteSecrets('owner/missing-repo', { secretName: 'CLASP_JSON_PROD' }),
      ).toThrow('process.exit called');

      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['api', 'repos/owner/missing-repo'],
        expect.anything(),
      );
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('存在しません'),
      );
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    test('should exit with code 1 when deleting fails due to permission or auth error', () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      mockSpawn({
        status: 1,
        stderr: 'HTTP 403: Resource not accessible by integration',
      });

      expect(() => deleteSecrets('owner/repo')).toThrow('process.exit called');
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to delete CLASPRC_JSON'),
      );
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    test('should exit with code 1 when deleting a custom secret fails due to non-404 error', () => {
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      mockSpawn({
        status: 1,
        stderr: 'HTTP 401: Bad credentials',
      });

      expect(() =>
        deleteSecrets('owner/repo', { secretName: 'CLASP_JSON_PROD' }),
      ).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    test('should warn and succeed for missing secrets whose names contain auth keywords', () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      for (const secretName of [
        'CLASP_JSON_AUTHENTICATION',
        'CLASP_JSON_FORBIDDEN',
        'CLASP_JSON_UNAUTHORIZED',
      ]) {
        vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
          const argList = (args ?? []) as string[];
          if (argList[0] === 'api' && argList[1] === 'repos/owner/repo') {
            return {
              stdout: JSON.stringify({ permissions: { push: true } }),
              stderr: '',
              status: 0,
              error: null,
              pid: 123,
              signal: null,
              output: ['', '', null],
            } as any;
          }
          return {
            stdout: '',
            stderr: `failed to delete secret ${secretName}: HTTP 404: Not Found`,
            status: 1,
            error: null,
            pid: 123,
            signal: null,
            output: ['', '', null],
          } as any;
        });
        deleteSecrets('owner/repo', { secretName });
      }

      expect(consoleWarnSpy).toHaveBeenCalledTimes(3);
      expect(mockExit).not.toHaveBeenCalled();
    });

    test('should exit with code 1 when deletion fails with HTTP 500 for a repository containing 404 in its name', () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
        const argList = (args ?? []) as string[];
        if (argList[0] === 'api' && argList[1] === 'repos/owner/repo-404') {
          return {
            stdout: JSON.stringify({ permissions: { push: true } }),
            stderr: '',
            status: 0,
            error: null,
            pid: 123,
            signal: null,
            output: ['', '', null],
          } as any;
        }
        return {
          stdout: '',
          stderr:
            'failed to delete secret CLASP_JSON_PROD: HTTP 500 (https://api.github.com/repos/owner/repo-404/actions/secrets/CLASP_JSON_PROD)',
          status: 1,
          error: null,
          pid: 123,
          signal: null,
          output: ['', '', null],
        } as any;
      });

      expect(() =>
        deleteSecrets('owner/repo-404', { secretName: 'CLASP_JSON_PROD' }),
      ).toThrow('process.exit called');

      expect(mockExit).toHaveBeenCalledWith(1);
      expect(consoleWarnSpy).not.toHaveBeenCalled();
    });

    test('should exit with code 1 when deletion fails without HTTP status and only URL contains 404', () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
        const argList = (args ?? []) as string[];
        if (argList[0] === 'api' && argList[1] === 'repos/owner/repo-404') {
          return {
            stdout: JSON.stringify({ permissions: { push: true } }),
            stderr: '',
            status: 0,
            error: null,
            pid: 123,
            signal: null,
            output: ['', '', null],
          } as any;
        }
        return {
          stdout: '',
          stderr:
            'failed to delete secret CLASP_JSON_PROD (https://api.github.com/repos/owner/repo-404/actions/secrets/CLASP_JSON_PROD): internal server error',
          status: 1,
          error: null,
          pid: 123,
          signal: null,
          output: ['', '', null],
        } as any;
      });

      expect(() =>
        deleteSecrets('owner/repo-404', { secretName: 'CLASP_JSON_PROD' }),
      ).toThrow('process.exit called');

      expect(mockExit).toHaveBeenCalledWith(1);
      expect(consoleWarnSpy).not.toHaveBeenCalled();
    });

    test('should exit with code 1 when --env does not exist on 404 response', () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
        const argList = (args ?? []) as string[];
        if (argList[0] === 'api' && argList[1] === 'repos/owner/repo') {
          return {
            stdout: JSON.stringify({ permissions: { push: true } }),
            stderr: '',
            status: 0,
            error: null,
            pid: 123,
            signal: null,
            output: ['', '', null],
          } as any;
        }
        return {
          stdout: '',
          stderr: 'HTTP 404: Not Found',
          status: 1,
          error: null,
          pid: 123,
          signal: null,
          output: ['', 'HTTP 404: Not Found', null],
        } as any;
      });

      expect(() =>
        deleteSecrets('owner/repo', {
          secretName: 'CLASP_JSON_PROD',
          env: 'typo-env',
        }),
      ).toThrow('process.exit called');

      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['api', 'repos/owner/repo/environments/typo-env'],
        expect.anything(),
      );
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Environment "typo-env" was not found'),
      );
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    test('should warn and succeed when --env exists but secret is missing (404)', () => {
      const consoleWarnSpy = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });

      vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
        const argList = (args ?? []) as string[];
        if (argList[0] === 'api' && argList[1] === 'repos/owner/repo') {
          return {
            stdout: JSON.stringify({ permissions: { push: true } }),
            stderr: '',
            status: 0,
            error: null,
            pid: 123,
            signal: null,
            output: ['', '', null],
          } as any;
        }
        if (
          argList[0] === 'api' &&
          argList[1] === 'repos/owner/repo/environments/prod'
        ) {
          return {
            stdout: JSON.stringify({ name: 'prod' }),
            stderr: '',
            status: 0,
            error: null,
            pid: 123,
            signal: null,
            output: ['{"name":"prod"}', '', null],
          } as any;
        }
        return {
          stdout: '',
          stderr: 'HTTP 404: Not Found',
          status: 1,
          error: null,
          pid: 123,
          signal: null,
          output: ['', 'HTTP 404: Not Found', null],
        } as any;
      });

      deleteSecrets('owner/repo', {
        secretName: 'CLASP_JSON_PROD',
        env: 'prod',
      });

      expect(spawnSync).toHaveBeenCalledWith(
        'gh',
        ['api', 'repos/owner/repo/environments/prod'],
        expect.anything(),
      );
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        expect.stringContaining('CLASP_JSON_PROD'),
      );
      expect(mockExit).not.toHaveBeenCalled();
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

    test('should fall back to os.homedir() when HOME/USERPROFILE is unset', () => {
      Object.defineProperty(process, 'platform', { value: 'linux' });
      delete process.env.HOME;

      expect(getClasprcPath()).toBe(path.join(os.homedir(), '.clasprc.json'));
    });
  });
});
