# @ciderjs/clasp-auth

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/@ciderjs/clasp-auth.svg)](https://www.npmjs.com/package/@ciderjs/clasp-auth)
[![GitHub Marketplace](https://img.shields.io/badge/Marketplace-@ciderjs/clasp--auth-blue?logo=github)](https://github.com/marketplace/actions/setup-clasp-auth)
[![GitHub issues](https://img.shields.io/github/issues/ciderjs/setup-clasp-auth.svg)](https://github.com/ciderjs/setup-clasp-auth/issues)

Google Apps Script (GAS) を GitHub Actions で CI/CD するための **clasp 認証補助ツール**。  
ローカルで `clasp login` した認証情報（`~/.clasprc.json`）とプロジェクト設定（`.clasp.json`）を GitHub Secrets にアップロード／削除し、CI/CD 環境でファイルを自動生成します。

---

## ⚠️ Prerequisites

このツールを利用するには以下が必要です:

- **GitHub CLI (`gh`)**
  - [インストール](https://cli.github.com/) してください
  - `gh auth login` を実行し、GitHub にログインしておく必要があります

- **Google Apps Script CLI (`clasp`)**
  - [インストール](https://github.com/google/clasp) してください
  - `clasp login` を実行し、Google アカウントでログインしておく必要があります

- **注意事項**
  - CI/CD は **実行者の Google アカウント情報** を利用して行われます
  - Secrets をアップロードするリポジトリは十分に注意してください  
    （誤ったリポジトリにアップロードすると、意図しない環境で認証情報が利用される可能性があります）

---

## ✨ Features

- **CLI**
  - `upload`: ローカルの `~/.clasprc.json` を `CLASPRC_JSON` として、`.clasp.json`（`-f` でファイル変更可）を `CLASP_JSON`（`-s` で Secret 名変更可）として GitHub Secrets にアップロード
  - `delete`: 登録済みの Secret（`CLASPRC_JSON`・`CLASP_JSON`、`-s` 指定時はその Secret のみ）を削除
  - `list`: 登録済みの clasp 関連 Secret（`CLASPRC_JSON`・`CLASP_JSON`・`CLASP_JSON_*`）を一覧表示
  - `verify`: ローカルの `~/.clasprc.json` と `.clasp.json`（`-f` で指定可）のフォーマットを検証
  - `--yes` オプションで確認プロンプトをスキップ可能
  - `--project-dir <path>` / `--file <path>` / `--secret-name <name>` / `--env <name>` オプションでマルチ環境（dev / prod）や GitHub Environments に対応
  - 実行前に **リポジトリの存在確認** と **編集権限チェック** を自動で行う

- **GitHub Action**
  - Secrets（`CLASPRC_JSON`・`CLASP_JSON` 等）から各ファイルを復元し、CI/CD 環境で `clasp push` を実行可能にする（`clasp_json_path` で `.clasp-dev.json` / `.clasp-prod.json` などへの復元先指定に対応）
  - ワークフロー終了後の **post アクション**で両ファイルを自動削除（クリーンアップ）
  - 復元ファイルのパーミッションを `0600` に設定し、同一ランナー上の他プロセスから保護

---

## 📦 Installation

グローバルインストール:

```bash
npm install -g @ciderjs/clasp-auth
```

プロジェクトローカル:

```bash
npm install --save-dev @ciderjs/clasp-auth
```

---

## 🚀 Usage

### 1. Secrets をアップロード (CLI)

まずローカルで `clasp login` を実行し、`~/.clasprc.json` を生成します。  
その後、以下のコマンドで GitHub Secrets にアップロードします:

```bash
npx @ciderjs/clasp-auth upload <owner/repo>
```

例（カレントディレクトリに `.clasp.json` がある場合、自動的に両方アップロードされます）:

```bash
npx @ciderjs/clasp-auth upload myorg/my-gas-app
```

`.clasp.json` が別ディレクトリにある場合:

```bash
npx @ciderjs/clasp-auth upload myorg/my-gas-app --project-dir ./my-project
```

登録される Secret:

- `CLASPRC_JSON` … `~/.clasprc.json` の内容を JSON 文字列として Base64 エンコードし保存
- `CLASP_JSON` … `.clasp.json` の内容を JSON 文字列として Base64 エンコードし保存（ファイルが存在する場合のみ）

---

### 2. Secrets を削除 (CLI)

登録済みの Secret（`CLASPRC_JSON` と `CLASP_JSON` の両方）を削除するには:

```bash
npx @ciderjs/clasp-auth delete <owner/repo>
```

確認プロンプトをスキップする場合:

```bash
npx @ciderjs/clasp-auth delete <owner/repo> --yes
```

---

### 3. GitHub Actions で利用 (Action)

Workflow 内で Secret をファイルに復元し、`clasp` が利用できるようにします。  
ワークフロー終了後に **post アクションで両ファイルを自動削除**します。

```diff yaml
 name: Deploy GAS
 on:
   push:
     branches: [ "main" ]

 jobs:
   deploy:
     runs-on: ubuntu-latest
     steps:
       - uses: actions/checkout@v7
       - uses: actions/setup-node@v7
         with:
           node-version: 24

+      - name: Setup clasp auth
+        uses: ciderjs/setup-clasp-auth@v1
+        with:
+          clasprc_json: ${{ secrets.CLASPRC_JSON }}
+          clasp_json: ${{ secrets.CLASP_JSON }}
+          # マルチ環境でファイル名を変える場合（省略時は .clasp.json）
+          # clasp_json_path: .clasp-prod.json

       - name: Install clasp
         run: npm install -g @google/clasp

       - name: Push to GAS
         run: clasp push
```

> [!NOTE]
> 入力名が `json` から `clasprc_json` に変更されました（v0.3.0 以降）。

> [!TIP]
> 通常はマイナー・パッチ更新を自動追従できる `ciderjs/setup-clasp-auth@v1` の利用を推奨します。サプライチェーンセキュリティを重視する環境では、特定のコミット SHA でのピン留め（例: `uses: ciderjs/setup-clasp-auth@<commit-sha> # v1.0.0`）を推奨します。

---

## 📖 Examples

### プライベートリポジトリで使用

```bash
# Secrets をアップロード
clasp-auth upload myorg/private-gas-project

# GitHub Actions で使用
# (workflow 例を参照)
```

### マルチ環境（dev / prod）での利用

#### パターン A: Repository Secrets にサフィックスを付ける（GitHub Free Private リポジトリ対応）

```bash
# ローカルから dev / prod それぞれの設定ファイルをアップロード
npx @ciderjs/clasp-auth upload myorg/my-gas-app -f .clasp-dev.json -s CLASP_JSON_DEV
npx @ciderjs/clasp-auth upload myorg/my-gas-app -f .clasp-prod.json -s CLASP_JSON_PROD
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

#### パターン B: GitHub Environments を使用する

```bash
npx @ciderjs/clasp-auth upload myorg/my-gas-app -f .clasp-dev.json --env dev
npx @ciderjs/clasp-auth upload myorg/my-gas-app -f .clasp-prod.json --env prod
```

### 複数プロジェクトの管理

```bash
# プロジェクトごとに異なるリポジトリにアップロード
clasp-auth upload myorg/project-a
clasp-auth upload myorg/project-b
```

---

## 🛠 Development

```bash
# ビルド
pnpm build

# テスト (Vitest)
pnpm test

# ローカルで CLI を試す
npm link
clasp-auth upload <owner/repo>
```

---

## 🔒 Security Considerations

- Secrets は 2 つ（`CLASPRC_JSON`・`CLASP_JSON`）のみを利用するため、管理が容易
- `.clasprc.json` / `.clasp.json` の内部構造変更にも強い
- 公開リポジトリではなくプライベートリポジトリでの利用を推奨
- Secrets を参照できるジョブを限定するために `permissions` を明示的に設定すること
- `.clasprc.json` の内容をログに出力しないこと
- 定期的に `clasp login` をやり直し、Secrets をローテーションすること
- GitHub Action は復元ファイルを `0600` パーミッションで保護し、ワークフロー終了後に **post アクションで自動削除**

---

## 🔧 Troubleshooting

### `gh: command not found`

GitHub CLI がインストールされていません。[こちら](https://cli.github.com/)からインストールしてください。

### `No .clasprc.json found`

`clasp login` を実行して認証情報を生成してください。

### `Permission denied`

`gh auth login` を実行し、適切な権限でログインしてください。

### `Repository not found`

リポジトリ名が正しいか確認してください (形式: `owner/repo`)。

---

## 🔄 Release

- タグ（例: `v1.0.0`）または GitHub Release を作成してリリースをトリガーします
- リリースノートは **GitHub の自動生成ノート** を利用
- npm publish は GitHub Actions の **OIDC Trusted Publishing（Provenance 付き）** により自動実行されます（`NPM_TOKEN` 不要）
- 安定版タグ（`v1.x.y` 等）の公開後、可動メジャータグ（`v1`）が最新リリースへ自動更新されます

---

## 📄 License

MIT
