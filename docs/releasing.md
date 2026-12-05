# 版本发布与 OSS 下载

## 发布流程

日常开发通过 PR 合并到 `main`。PR 和 `main` 都运行格式检查、构建和测试，普通合并只生成 CI 制品。Release Please 根据约定式提交自动创建或更新发布 PR，修改 `upload-work-schedule/package.json`、`package-lock.json`、`CHANGELOG.md` 和根版本清单。维护者审核并合并发布 PR 后，工具创建 `v<版本号>` Tag 和 GitHub Release，工作流从该 Tag 重新校验、构建并上传 OSS。

建议使用 Squash 合并，PR 标题采用以下形式：

| 标题 | 版本变化 |
|---|---|
| `fix: 修复员工映射` | 补丁版本，例如 1.0.0 → 1.0.1 |
| `feat: 支持新布局` | 次版本，例如 1.0.0 → 1.1.0 |
| `feat!: 修改不兼容的计划格式` | 主版本，例如 1.0.0 → 2.0.0 |
| `docs:`、`ci:`、`chore:` | 默认不单独触发版本升级 |

初次接入以当前 `1.0.0` 为版本基线，`bootstrap-sha` 限定从接入前的提交之后收集变更；它不会补造 `v1.0.0` Release。后续版本由工具计算，不要逐次手改清单或移动已发布 Tag。当前流水线只发布稳定的 `vMAJOR.MINOR.PATCH` 版本。

Release Please 的[版本清单说明](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md)和[Action 文档](https://github.com/googleapis/release-please-action)提供了详细行为。

## GitHub 配置

1. 创建仅作用于此仓库的 Fine-grained personal access token，赋予 `Contents`、`Pull requests`、`Issues` 的读写权限；保存为仓库 Actions Secret：`RELEASE_PLEASE_TOKEN`。它负责发布 PR、标签及 Release，不能用于访问排班系统。设置有效期并按期轮换。
2. Token 使用者需要具备该仓库的相应权限。使用独立 Token 可让机器人创建或更新的发布 PR 正常触发 CI；本流程不依赖机器人 Tag 再触发另一个工作流。
3. `main` 的 Ruleset 要求 PR 和 `Build and test` 检查通过，建议启用 Squash 合并。发布 PR 也必须经过审核和检查。
4. 对 `v*` Tag 限制修改、删除和创建权限；保留发布机器人的创建权限。

普通 PR 不会运行 Release Please，也不会取得 OSS 凭证。OSS 上传位于独立 Job；发布前会核对 Tag、package、锁文件和版本清单，并要求 Tag 提交属于 `main` 且对应已发布的稳定 GitHub Release。

## 阿里云配置

保留已有仓库 Actions Variables：

| 变量 | 内容 |
|---|---|
| `ALIYUN_ROLE_ARN` | 发布角色 ARN |
| `ALIYUN_OIDC_PROVIDER_ARN` | 实际 OIDC 身份提供商 ARN |
| `OSS_BUCKET` | 下载 Bucket 名 |
| `OSS_REGION` | Bucket 地域，例如 `cn-hangzhou` |
| `OSS_ENDPOINT` | 该 Bucket 可用的公网 Endpoint |

身份提供商的客户端 ID、工作流 audience 和角色的 `oidc:aud` 均为 `sts.aliyuncs.com`，`oidc:iss` 为 `https://token.actions.githubusercontent.com`。工作流在 `main` 的 push 上直接承接发布，手动补发也要求选 `main`，因此信任策略保持 **main 分支的 subject**，不用改成 Tag subject。按仓库当前默认格式应为：

```text
repo:lonverce@29081995/sirloin-skills@1483967507:ref:refs/heads/main
```

以 `Show OIDC trust claims` 步骤输出的实际 `iss`、`aud`、`sub` 为准；它不会输出完整 Token。`Principal.Federated` 必须与实际提供商 ARN 一致，例如名称 `github_actions` 中的下划线不能换成连字符。

将角色的 OSS 自定义权限改到 `skills/` 前缀，替换下列 Bucket 占位符：

```json
{
  "Version": "1",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["oss:GetObject", "oss:PutObject"],
      "Resource": ["acs:oss:*:*:<你的Bucket>/skills/upload-work-schedule/*"]
    }
  ]
}
```

下载是否公开由 Bucket/Object 的读取权限决定；使用私有 Bucket 时需签名访问，公开下载时需确保版本文件和最新入口均可读。使用自定义 HTTPS 域名时，按 Bucket 的地域和接入要求配置域名及证书。

## 制品路径与 @latest

以 `v1.1.0` 为例：

```text
skills/upload-work-schedule/
  v1.1.0/
    upload-work-schedule-1.1.0.zip
    SHA256SUMS
    release.json
  @latest         → v1.1.0 的 ZIP 副本（可更新的下载入口）
  @latest.json    最新正式版本的元数据
```

固定版本的文件如已存在，必须与本次内容完全相同才允许复用，不以新内容覆盖。ZIP 的条目顺序与时间戳固定，相同源代码及锁定工具链可重复打包。所有版本的发布 Job 共用串行锁，补发旧版本不会使 `latest` 倒退。

下载最新版本可使用：

```text
https://<下载域名>/skills/upload-work-schedule/@latest
```

最新入口使用独立的 ZIP 对象，设置 `Content-Disposition` 为实际带版本的文件名、`Cache-Control` 为 `no-cache`；具体版本的文件保留在版本目录。

未来的 `upload-work-schedule@latest` 安装器可先读取：

```text
https://<下载域名>/skills/upload-work-schedule/@latest.json
```

它返回 `name`、`version`、`tag`、`commit`、`archive`、`sha256` 和 `key`，例如 `key` 为 `skills/upload-work-schedule/v1.1.0/upload-work-schedule-1.1.0.zip`。安装器应使用这个固定 `key` 下载并核对 SHA-256，不能读取元数据后改用可变的 `@latest` 下载。当前提供下载入口与元数据协议，尚未实现 `skill@latest` 安装命令。

先完成固定版本上传，再更新最新下载对象，最后写入 `@latest.json` 作为发布标记。两个最新入口不是跨对象事务；自动安装应以 `@latest.json` 为准，更新中断可补发同一版本修复入口。最新入口均设置 `Cache-Control: no-cache`；如使用 CDN，需让 `skills/upload-work-schedule/@latest*` 遵循回源缓存头或配置不缓存规则，固定版本可长期缓存。

## 失败补发与验证

上传失败可以先在对应 Actions 运行中重跑失败 Job。也可以在 `CI and OSS Release` 的 **Run workflow** 中选择 `main`，填写已存在的稳定 Release Tag，例如 `v1.1.0`。补发会验证 GitHub Release 和 Tag，重新构建对应版本，复用内容一致的既有文件；不会创建新版本或把旧版本提升为最新。

本地检查命令（仓库根目录）：

```sh
node --test .github/scripts/*.test.mjs
npm --prefix upload-work-schedule run format:check
npm --prefix upload-work-schedule run build
npm --prefix upload-work-schedule test
npm --prefix upload-work-schedule run pack:skill
```

发布工具测试使用模拟 OSS，不访问真实 Bucket。首次线上发布后，应检查版本目录、`@latest.json` 的版本及 SHA-256，以及 `@latest` 的实际下载内容。OSS 上传与排班系统的正式上传是两个独立流程，发布 Skill 不会提交员工排班。
