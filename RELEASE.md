# Plan-Year-Month-Day 1.1.0

## 更新内容

- 写任务时输入 `[[` 就能搜索并插入笔记链接。日卡、月表和年历都能直接打开链接，支持别名和标题。
- 日卡、月表、月任务编辑框和年历同步显示月任务。旧版学习记录里尚未排期的目标也会显示。月累计达标后自动勾选并划线，进度回落时同步恢复，手动勾选的任务保留完成状态。
- 月任务改名时保留本月逐日计数和自定目标。遇到同名记录会提示换名，避免覆盖。
- 拖动月表左侧的六点手柄调整顺序，也可点击手柄选择上移或下移，或使用上下方向键。排序按月保存在插件设置中，所有视图同步更新。
- 年历每个月都保留「＋ 月任务」入口。复选框和月份标记对齐标题首行，同排月份的分隔线随标题换行自动对齐。月表里的计数背景铺满整行。

## What's new

- Type `[[` in a task to find a note or heading. Links and aliases work in daily cards, the monthly grid and the calendar.
- The board shows the same monthly tasks and completion state in every view, including unscheduled goals from older study logs. Reaching a target checks and strikes through the task. Falling below the target clears automatic completion while preserving manual checks.
- Renaming a monthly task keeps its daily counts and custom target for that month. The board warns before a name conflict could overwrite existing records.
- Drag the six-dot handle in the monthly grid, click it for move options, or use the arrow keys. The board saves each month's order in plugin settings and applies it across views.
- Every calendar month has an add button below its tasks. First-line markers and row dividers stay aligned when titles wrap. Count backgrounds fill the monthly grid rows.

Tested on Obsidian 1.16.2 for macOS at narrow and wide desktop widths. All 32 automated tests passed. Physical mobile devices were not tested.

[Installation](https://github.com/Tang-Jay/plan-year-month-day#manual-installation) · [中文说明](https://github.com/Tang-Jay/plan-year-month-day/blob/main/README.zh-CN.md)
