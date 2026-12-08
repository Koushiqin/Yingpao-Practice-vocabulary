# 背单词 Demo 浅蓝主题

视觉参考为 ExamGuru 登录后的「教学首页」，查看日期为 2026-12-08。页面使用浅蓝画布、低对比度卡片边框和深蓝文字。教师端的批改完成提示使用浅色底、常规文字和有色边框表示状态。 [宿主入口](https://exam.1mpower.com/)

`app/globals.css` 由根布局加载，首页和词书页共用。学习和复习页可沿用这些变量。

| 用途 | Demo 变量 | 宿主取值 |
| --- | --- | --- |
| 页面背景 | `--color-background` | `--bg`，`color-mix(in srgb, #e6ecf8 45%, #f7f9ff)` |
| 主按钮与悬停 | `--color-primary` / `--color-primary-hover` | `--accent` / `--accent-ink`，`#2753e0` / `#2146c4` |
| 主按钮文字 | `--color-primary-text` | `#ffffff` |
| 卡片与边框 | `--color-surface` / `--color-border` | `--card` / `--line`，`color-mix(in srgb, #f7f9ff 40%, #fff)` / `#0b13301f` |
| 主文字与次要文字 | `--color-text` / `--color-muted` | `--ink` / `--muted`，`#0b1330` / `#475673` |
| 中性状态提示 | `--color-status-*` | `--paper` 底色 `#f7f9ff`、`--ink` 文字、30% 主色与边框色混合的描边 |

Demo 使用 16px 卡片和提示圆角、12px 按钮圆角，字体沿用宿主中文系统字体回退顺序。主按钮采用宿主链接按钮的纯色用法。键盘焦点使用 3px 主色描边。
