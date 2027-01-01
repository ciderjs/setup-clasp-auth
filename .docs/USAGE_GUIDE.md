# @ciderjs/clasp-auth 利用ガイド

## 1. 概要 (Introduction)

### このパッケージが解決する課題

Google Apps Script (GAS) をチーム開発する場合、`@google/clasp` を使ってローカルで開発し、GitHub Actions で CI/CD を行うのが一般的なワークフローです。しかし、この構成には以下の課題があります。

| 課題 | 詳細 |
| ------ | ------ |
| **認証情報の手動管理** | `clasp login` で生成される `~/.clasprc.json` には OAuth トークンが含まれており、CI 環境へ安全に渡す仕組みを自前で構築する必要がある |
| **プロジェクト設定の管理** | `.clasp.json`（scriptId 等）もリポジトリに含めたくない場合、別途 Secrets 管理が必要 |
| **Secrets の登録が煩雑** | `.clasprc.json` の内容を手動でコピーし、GitHub Secrets に正しいフォーマットで登録する作業はミスが起きやすい |
| **CI 環境での復元** | Secrets から各ファイルを復元するシェルスクリプトを各リポジトリで書く必要がある |
| **クリーンアップ** | ジョブ終了後に認証ファイルが残留しないよう `if: always()` でのクリーンアップを忘れると情報漏洩リスクになる |

`@ciderjs/clasp-auth` は、これらの課題を **CLI + Library + GitHub Action** の構成で解決します。

- **CLI**: ローカルの `~/.clasprc.json`（v2 / v3）と `.clasp.json` をスキーマ検証し、Base64 エンコードして GitHub Secrets（`CLASPRC_JSON` / `CLASP_JSON` 等）へワンコマンドでアップロード・削除・検証
- **Library**: 副作用のないエントリポイント（`@ciderjs/clasp-auth`）からバリデーション関数や Secrets 操作ヘルパーを型付きでインポート可能
- **GitHub Action**: Secrets から両ファイルを復元し、CI/CD 環境で `clasp push` を即座に実行可能にする。平文 JSON・機密トークンの `core.setSecret()` マスキング、実体パス検証・シンボリックリンク拒否、`0600` パーミッション作成、**post アクションによる自動クリーンアップ**を搭載

---

## 2. 基本的な使い方 (Basic Usage)

### 前提条件

- **Node.js**: `^22.13.0 || >=24.0.0`（GitHub Action は `node24` ランタイム）
- 以下のツールがインストール・認証済みであること

```bash
# GitHub CLI のインストールと認証
gh auth login

# clasp のインストールとログイン
npm install -g @google/clasp
clasp login
```

### インストール

```bash
# グローバルインストール（推奨）
npm install -g @ciderjs/clasp-auth

# または npx で直接実行（インストール不要）
npx @ciderjs/clasp-auth <command>
```

### Secrets のアップロード

```bash
# 対話的に確認プロンプトが表示される
clasp-auth upload owner/repo

# 確認プロンプトをスキップ
clasp-auth upload owner/repo --yes

# .clasp.json が別ディレクトリにある場合
clasp-auth upload owner/repo --project-dir ./my-project

# マルチ環境向け: ファイル名・Secret 名・GitHub Environment を指定
clasp-auth upload owner/repo -f .clasp-prod.json -s CLASP_JSON_PROD
clasp-auth upload owner/repo -f .clasp-prod.json --env prod
```

このコマンドは内部で以下の処理を実行します。

1. `owner/repo` 形式チェックおよび `gh api repos/owner/repo` でリポジトリの存在確認・push 権限チェック
2. `~/.clasprc.json` を読み込み、JSON 構文および `validateClaspConfig`（clasp v2 / v3 対応）でスキーマ検証後に正規化・Base64 エンコード
3. カレントディレクトリ（または `--project-dir` / `--file`）の `.clasp.json` が存在すれば、`validateClaspProjectConfig`（`scriptId` 必須）でスキーマ検証後に正規化・Base64 エンコード
4. 両方の検証を通過したあとで `gh secret set` を実行してアップロード

### Secrets の削除

```bash
# CLASPRC_JSON と CLASP_JSON を削除
clasp-auth delete owner/repo

# 確認プロンプトをスキップ
clasp-auth delete owner/repo --yes

# カスタム Secret のみ削除（CLASPRC_JSON は保護される）
clasp-auth delete owner/repo -s CLASP_JSON_PROD --yes

# GitHub Environment 指定で削除
clasp-auth delete owner/repo --env prod --yes
```

> [!NOTE]
> `-s` / `--secret-name` を省略した場合、削除対象は `CLASPRC_JSON` と `CLASP_JSON` のみです。`CLASP_JSON_*` などのカスタム名 Secret は `-s` で個別に指定してください。
> 対象 Secret が存在しない場合（404）は警告のみで終了コード `0` となりますが、権限不足・未認証・ネットワーク失敗等のエラー時は終了コード `1` で終了します。

### Secrets の一覧確認

```bash
clasp-auth list owner/repo
clasp-auth list owner/repo --env prod
```

`CLASPRC_JSON`・`CLASP_JSON`・`CLASP_JSON_*` に一致する Secret を一覧表示します。

### ローカル認証情報の検証

```bash
# .clasprc.json と .clasp.json を検証
clasp-auth verify

# 別ディレクトリ・カスタムファイル名を指定して検証
clasp-auth verify --project-dir ./my-project --file .clasp-prod.json
```

- `~/.clasprc.json`: clasp v2（`token` + `oauth2ClientSettings`）または clasp v3（`tokens.<profile>`）の必須フィールドを検証
- `.clasp.json`: `scriptId` の存在を検証（`--file` 未指定かつファイルが存在しない場合はスキップ）

### GitHub Actions で復元

```yaml
name: Deploy GAS
on:
  push:
    branches: ["main"]

permissions:
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24

      # clasp-auth Action で .clasprc.json と .clasp.json を復元
      # ワークフロー終了後に post アクションで自動削除される
      - name: Setup clasp auth
        uses: ciderjs/setup-clasp-auth@v1
        with:
          clasprc_json: ${{ secrets.CLASPRC_JSON }}
          clasp_json: ${{ secrets.CLASP_JSON }} # optional
          # clasp_json_path: .clasp-prod.json   # optional (default: .clasp.json)

      - name: Install clasp
        run: npm install -g @google/clasp

      - name: Push to GAS
        run: clasp push
```

Action の処理フロー:

**main アクション（ジョブ開始時）**:

1. `clasprc_json` を Base64 デコード・JSON オブジェクト検証し、平文 JSON および機密フィールド（`access_token`, `refresh_token`, `client_secret`, `clientSecret`, `id_token`）を `core.setSecret()` でマスキング
2. `~/.clasprc.json` がシンボリックリンクやディレクトリでないことを確認し、通常ファイルが既に存在する場合は警告を出力。`core.saveState()` を先行登録したうえで `mode: 0o600` で書き出し
3. `clasp_json` が指定されている場合、`clasp_json_path` の相対パス検証 + `realpathSync` による親ディレクトリの実体パス検証を行ったうえで同様に書き出し・state 登録

**post アクション（ジョブ終了時）**:

1. state から各ファイルパスを取得し、ファイルが存在すれば削除（失敗してもジョブ全体を失敗にせず警告を出力）

---

## 3. 実践的な活用方法とベストプラクティス (Advanced Recipes)

### レシピ 1: マルチ環境（dev / prod）の運用

```bash
# Repository Secrets に環境ごとのサフィックスを付けて登録
clasp-auth upload myorg/my-gas-app -f .clasp-dev.json -s CLASP_JSON_DEV --yes
clasp-auth upload myorg/my-gas-app -f .clasp-prod.json -s CLASP_JSON_PROD --yes
```

```yaml
- name: Setup clasp auth (prod)
  uses: ciderjs/setup-clasp-auth@v1
  with:
    clasprc_json: ${{ secrets.CLASPRC_JSON }}
    clasp_json: ${{ secrets.CLASP_JSON_PROD }}
    clasp_json_path: .clasp-prod.json

- name: Push to GAS (prod)
  run: npx clasp -P .clasp-prod.json push
```

GitHub Environments を使う場合は `--env dev` / `--env prod` を指定し、Workflow 側の `environment:` と組み合わせて管理できます。

### レシピ 2: 複数リポジトリへの一括アップロード

```bash
#!/bin/bash
set -euo pipefail

REPOS=("myorg/gas-project-a" "myorg/gas-project-b" "myorg/gas-project-c")

for repo in "${REPOS[@]}"; do
  clasp-auth upload "$repo" --yes
done
```

### レシピ 3: Secrets のローテーション運用

```bash
# 1. ローカルで再ログイン
clasp login

# 2. 認証情報の妥当性を検証
clasp-auth verify

# 3. Secrets を更新（.clasp.json も合わせて更新される）
clasp-auth upload owner/repo --yes
```

### レシピ 4: ライブラリとしての利用とテストモックパターン

v1.0.2 より、パッケージのデフォルトエントリポイント（`@ciderjs/clasp-auth`）は CLI 実行の副作用を持たないライブラリとして分離されました。バリデーションやユーティリティを直接インポートして利用できます。

```typescript
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  checkRepoAccess,
  uploadSecrets,
  validateClaspConfig,
  validateRepoFormat,
} from '@ciderjs/clasp-auth';

vi.mock('node:child_process', () => ({
  spawnSync: vi.fn(),
}));
vi.mock('node:fs');

describe('programmatic usage', () => {
  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  test('validates repo format and clasp config', () => {
    expect(validateRepoFormat('owner/repo')).toBe(true);
    expect(
      validateClaspConfig(
        JSON.stringify({
          tokens: {
            default: {
              type: 'authorized_user',
              client_id: 'client-id',
              client_secret: 'client-secret',
              refresh_token: '1//refresh',
            },
          },
        }),
      ),
    ).toBe(true);
  });

  test('checks repo access with mocked spawnSync', () => {
    vi.mocked(spawnSync).mockReturnValue({
      stdout: JSON.stringify({ permissions: { push: true } }),
      stderr: '',
      status: 0,
      error: undefined,
      pid: 123,
      signal: null,
      output: [null, '', ''],
    });

    expect(checkRepoAccess('owner/repo')).toEqual({
      exists: true,
      canPush: true,
    });
  });

  test('uploads secrets when valid fixtures exist', () => {
    vi.mocked(fs.existsSync).mockReturnValue(true);
    vi.mocked(fs.readFileSync)
      .mockReturnValueOnce(
        JSON.stringify({
          tokens: {
            default: {
              type: 'authorized_user',
              client_id: 'client-id',
              client_secret: 'client-secret',
              refresh_token: '1//refresh',
            },
          },
        }),
      )
      .mockReturnValueOnce(JSON.stringify({ scriptId: 'my-script-id' }));
    vi.mocked(spawnSync).mockReturnValue({
      stdout: '',
      stderr: '',
      status: 0,
      error: undefined,
      pid: 123,
      signal: null,
      output: [null, '', ''],
    });

    uploadSecrets('owner/repo');
    expect(spawnSync).toHaveBeenCalledTimes(2);
  });
});
```

---

## 4. 型定義と API リファレンス (API Highlights)

### ClaspConfig（v2 / v3 対応）

```typescript
export interface ClaspV2Config {
  token: {
    access_token: string;
    refresh_token: string;
    scope: string;
    token_type: string;
    expiry_date: number;
  };
  oauth2ClientSettings: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  };
}

export interface ClaspV3TokenEntry {
  type?: string;
  client_id: string;
  client_secret?: string;
  refresh_token?: string;
  access_token?: string;
  scope?: string;
  token_type?: string;
  expiry_date?: number;
}

export interface ClaspV3Config {
  tokens: Record<string, ClaspV3TokenEntry>;
}

export type ClaspConfig = ClaspV2Config | ClaspV3Config;
```

### ClaspProjectConfig

```typescript
export interface ClaspProjectConfig {
  scriptId: string;
  rootDir?: string;
  projectId?: string;
  parentId?: string[];
}
```

### 主要な関数

| 関数 | 説明 | 引数 | 戻り値 |
| ------ | ------ | ------ | -------- |
| `checkRepoAccess(repo)` | `owner/repo` 形式チェック後、リポジトリの存在確認と push 権限チェックを実行 | `repo: string` | `{ exists: boolean; canPush: boolean; error?: string }` |
| `validateRepoAccess(repo)` | `checkRepoAccess` のラッパー。失敗時に原因別エラーメッセージを出力 | `repo: string` | `boolean` |
| `uploadSecrets(repo, options?)` | `~/.clasprc.json` と `.clasp.json` を検証・エンコードし GitHub Secrets に登録 | `repo: string`, `options?: UploadOptions` | `void` |
| `deleteSecrets(repo, options?)` | GitHub Secrets から対象 Secret を削除（未存在以外は非ゼロ終了） | `repo: string`, `options?: DeleteOptions` | `void` |
| `isClaspSecretName(name)` | `CLASPRC_JSON` / `CLASP_JSON` / `CLASP_JSON_*` に該当するか判定 | `name: string` | `boolean` |
| `validateClaspConfig(content)` | JSON 文字列が有効な `.clasprc.json`（v2 / v3）形式か検証 | `content: string` | `boolean` |
| `validateClaspProjectConfig(content)` | JSON 文字列が有効な `.clasp.json` 形式か検証 | `content: string` | `boolean` |

### ユーティリティ関数

| 関数 | 説明 |
| ------ | ------ |
| `getClasprcPath()` | OS に応じた `~/.clasprc.json` のパスを返す（`USERPROFILE` / `HOME` 未設定時は `os.homedir()` にフォールバック） |
| `getClaspJsonPath(projectDir?, claspFile?)` | 指定ディレクトリ（デフォルト: cwd）とファイル名（デフォルト: `.clasp.json`）のパスを返す |
| `validateRepoFormat(repo)` | `owner/repo` 形式かつパストラバーサルを含まないか検証 |
| `validateSecretName(name)` | GitHub Secret 命名規則（`^[A-Za-z_][A-Za-z0-9_]*$`）を検証 |
| `encodeToBase64(content)` | UTF-8 文字列を Base64 エンコード |
| `decodeFromBase64(encoded)` | Base64 文字列を UTF-8 デコード |
| `runGhCommand(args, input?)` | `gh` コマンドを `spawnSync` で安全に実行（シェル非経由） |

---

## 5. セキュリティ・トラブルシューティング

### ⚠️ セキュリティに関する注意事項

| 注意点 | 推奨対策 |
| -------- | ---------- |
| `.clasprc.json` には OAuth トークンが含まれる | **プライベートリポジトリ** での利用を推奨 |
| CI ログにトークンが露出するリスク | Workflow で内容を出力しない（Action 側でも平文 JSON と機密フィールドを自動マスキング） |
| 認証情報の共有範囲 | `permissions` を最小限（例: `contents: read`）に設定 |
| トークンの有効期限 | 定期的に `clasp login` → `clasp-auth upload` でローテーション |
| セルフホストランナーでの既存ファイル | 既存ファイルがある場合は警告を出して上書きし、post で削除されるため、エフェメラルランナーまたは専用ユーザーでの実行を推奨 |
| ファイルの読み取り保護 | 復元ファイルは `0600` パーミッションで直接作成され、シンボリックリンク上書きは拒否される |

### 付録: CLI コマンド一覧

```text
@ciderjs/clasp-auth

Commands:
  upload <repo>    Upload local ~/.clasprc.json and .clasp.json credentials
                   to GitHub Secrets via `gh secret set`
  delete <repo>    Delete clasp-related GitHub Secrets from repository
                   (CLASPRC_JSON and CLASP_JSON, or --secret-name only)
  list <repo>      List clasp-related GitHub Secrets
  verify           Verify local .clasprc.json and .clasp.json are valid

Options:
  -v, --version              バージョンを表示
  -h, --help                 ヘルプを表示

upload / delete 共通オプション:
  -y, --yes                  確認プロンプトをスキップ
  -s, --secret-name <name>   対象とする .clasp.json 用 Secret 名
  -e, --env <name>           GitHub Environment 名

upload / verify 共通オプション:
  -p, --project-dir <path>   .clasp.json の探索ディレクトリ（デフォルト: cwd）
  -f, --file <path>          .clasp.json のファイル名またはパス（デフォルト: .clasp.json）

list オプション:
  -e, --env <name>           GitHub Environment 名
```
