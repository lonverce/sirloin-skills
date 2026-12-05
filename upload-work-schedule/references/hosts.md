# 电脑端安装与宿主接入

查阅日期：2026-12-05。三种宿主执行同一个 `scripts/cli.mjs`，使用相同计划/profile/数据目录。不需要 Sirloin、.NET、MySQL、Redis、Docker、浏览器插件或 MCP。手机 App、手机执行和云电脑不在支持范围。

## 程序安装与更新

从发布目录或 zip 取得 `upload-work-schedule/` 整个文件夹，放在选定的宿主 Skill 根目录内，目录名必须保留。需要本机 Node.js 22.12+；请选择仍在支持期的 LTS（见 [Node 官方发布表](https://nodejs.org/en/about/previous-releases)）。宿主本身可能要求更高版本，取两者较高者。脚本实测版本 Node 22.22.3，尚未逐一实测其他 LTS/Windows/Linux。

在该目录运行一次：

```text
npm ci --omit=dev --ignore-scripts
node "<Skill绝对路径>/scripts/cli.mjs" doctor
```

已包含预编译 JavaScript，不需要 TypeScript 编译。首次 npm 安装需访问包仓库；运行时脚本只访问现有排班系统或显式本机模拟服务。生产依赖 ExcelJS 4.4.0、tough-cookie 6.1.0，锁文件固定传递依赖；ExcelJS 的 uuid 覆盖到兼容 CommonJS 的 11.1.1，消除已知旧版审计项（仅使用 v4，合成工作簿回归验证）。源码、测试和构建工具供维护者使用，不是员工运行前提。

更新时替换安装目录中的程序/指令/锁文件，重新执行 npm ci；保留 `~/.sirloin-schedule` 或自定义员工数据目录，不将其放进 Skill 目录。三个宿主共用同一个绝对数据目录；每次命令都传 `--data-dir`，或在宿主启动环境设 `SIRLOIN_SCHEDULE_DATA_DIR`。

## Codex

依据 [OpenAI 官方 Skill 文档](https://learn.chatgpt.com/docs/build-skills)（旧 developers.openai.com/codex/skills 链接现重定向至此）。项目级放 `<项目>/.agents/skills/upload-work-schedule/`，用户级放 `~/.agents/skills/upload-work-schedule/`。Codex 会发现这些位置的 SKILL.md；用 `/skills` 或 `$upload-work-schedule` 显式调用，也可按描述匹配。若未出现，重启并检查禁用配置/重复同名技能。复制完整目录即可，无需符号链接。

示例请求：`$upload-work-schedule 帮我分析“/本地路径/十二月 排班.xlsx”，先确认班次映射并预览，再由我确认上传。`

让当前会话可读源 Excel 和 Skill 文件，可在员工数据目录写 JSON/锁/回执、执行 Node，并访问排班域名。按自身 Codex 环境配置本地终端和网络权限；不要求无条件自动批准。宿主执行许可和本 Skill 的精确业务确认是两回事，前者不能代替后者。

## Cline

依据 [Cline 官方 Skills 文档](https://docs.cline.bot/customization/skills)。项目级 `<workspace>/.cline/skills/upload-work-schedule/`，用户级 `~/.cline/skills/upload-work-schedule/`；Windows 用户级在用户目录的 `.cline\skills`。从 Cline 面板的 Skills 菜单检查是否启用，用 `/upload-work-schedule` 或描述匹配触发。同名全局 Skill 优先于项目 Skill，应避免旧版遮蔽。

使用允许本地文件读取和终端执行的工作环境，在 Act 模式执行命令；按 Cline 的工具权限设置允许所需文件、Node 和网络。可以保留逐命令许可，不要关闭所有宿主限制来安装 Skill。示例请求和业务工作流与 Codex 相同，仅触发方式不同。本机未安装 Cline，未宣称其具体版本实测通过。

## DeepSeek Harness（DSH）

这里指 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)，不是 DeepSeek 手机聊天 App。依据 [官方 Skill 子系统文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/skills.md)。核对 master 文档及根 package.json 的版本为 `0.2.3-alpha.3`；该快照宿主 Node 要求 `^24.22.3 || >=26.13.1`，高于本 Skill 的最低要求；安装 DSH 时按实际 release 的要求选 Node。这些为文档快照，并非本机已安装版本。

项目级推荐 `<projectRoot>/.dsh/skills/upload-work-schedule/`；也支持 `.agents/skills/`，可与 Codex 共享一份目录。用户级为 `<dshHome>/skills/` 或 `<agentsHome>/skills/`，自定义根用 `Config.customSkillDirs`。项目根按最近祖先 `.git` 判定，无则当前目录。每个根直接包含 `<name>/SKILL.md`，不要额外嵌套任意层目录。

同一层的优先级：项目 `.dsh/skills` 100 → 项目 `.agents/skills` 200 → 自定义目录 300 → 用户 dsh 400 → 用户 agents 500 → bundled 600；更近的 scope 层可覆盖全局层，不能仅按根目录排名推断全部 scope。检查旧同名 Skill 遮蔽。用 `/upload-work-schedule` 显式调用，或由模型的 `skill` 工具按目录加载。

DSH 需要实际配置文件/本地终端工具和沙箱中的源 Excel、Skill、数据目录访问，以及排班网络访问；仅启用 Skill provider 并不自动具备脚本执行能力。按所装 DSH 的终端/沙箱/provider 配置检查，先运行 doctor 和本机 demo，再上传。未在本机安装/运行 DSH，不把官方目录支持等同于实际宿主验收。

## 中文、空格路径与数据边界

macOS/Linux/zsh 或 Bash 的形式示例（用实际绝对路径替换占位符）：

```text
node "/Users/员工/Agent Skills/upload-work-schedule/scripts/cli.mjs" inspect-workbook --input "/Users/员工/排班资料/分析 输入.json" --data-dir "/Users/员工/排班资料/员工 数据"
```

Windows PowerShell：

```text
node "C:\Users\员工\Agent Skills\upload-work-schedule\scripts\cli.mjs" inspect-workbook --input "C:\Users\员工\排班资料\分析 输入.json" --data-dir "C:\Users\员工\排班资料\员工 数据"
```

JSON 文件里的 Windows 路径需写 `C:/Users/...` 或转义反斜杠 `C:\\Users\\...`。业务逻辑不用 shell，切换工作目录不影响绝对路径；上述 Windows 形式为接入指导，尚未实机测试。

脚本本机读写不等于模型本地推理。Agent 使用云模型时，发送给 Agent 的样例、员工姓名、符号、映射和错误等可能离开本机。工具默认限制样例/摘要，不把完整逐日矩阵当作对话输入；本地 records 仍含员工信息，按员工日常文件方式保管。
