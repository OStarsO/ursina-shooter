# 星射击 STAR SHOOTING · 网页版

基于 Three.js 的 3D 射击游戏，在原 Ursina 桌面版基础上重构为纯前端网页版，本地静态服务即可游玩，无需联网。

> **许可证：PolyForm Noncommercial License 1.0.0 —— 仅限非商业用途。**
> 个人学习、研究、娱乐、教学与非营利组织使用均被允许；任何商业用途（含商用产品集成、付费分发、商业服务）需另行获得作者授权。详见 [LICENSE](LICENSE)。

## 功能一览

- **主界面四页**：主页 / 武器库 / 战绩 / 设置，四页共用训练场 3D 实景背景，镜头按页平滑切换。
- **武器库**：AK、USP、军刀、AWM、沙漠之鹰五把 3D 实模展示；等级解锁武器与准星样式（圆点 Lv2、AWM Lv3、T 形 Lv4、沙鹰 Lv5、粗十字 Lv6）。
- **训练场**：10 / 25 / 50 米钢靶与山城人形靶；自由训练、限时课目（speed10 / acc25 / long50 / 激光移动靶）与 S/A/B/C 评级。
- **对战图 · 前哨遭遇战**：波次敌人（冲锋 / 重装 / 侦察 / 游走）、掩体碰撞、拾取补给、受击方向提示与低血反馈。
- **成长与战绩**：XP 等级、解锁提示、本地战绩与对局记录（`localStorage`）。
- **多张 3D 地图与地图预览页**（`maps.html`）。
- **离线缓存**：Service Worker（`sw.js`）。
- 联机入口（单挑 / 团队竞技）为「建设中」占位，尚未接入联机层。

## 运行

需要 Python 3（只用标准库）与现代浏览器（支持 WebGL / ES Modules）。

- Windows：双击 `启动网页版.bat`
- 或命令行：`python web_server.py`
- 浏览器会自动打开 `http://localhost:8137/index.html`（等 0.8 秒），关闭窗口即停止服务。

网页版使用 ES Modules，`file://` 直接打开会被浏览器 CORS 拦截，需要通过本地服务访问。

## 目录结构

```
index.html        主界面（四页视图 + 训练场 HUD）
maps.html         地图预览 / 规划页
css/              界面样式（menu / fx / training / maps）
js/               主界面、训练场、3D 场景与数据（data.js / main.js / training.js / home_scene.js / maps.js）
lib/              Three.js 本地副本（three.module.js + addons）
fonts/            界面字体（含 OFL 授权说明）
maps/             3D 地图 GLB 与布局 JSON
models/           武器与士兵模型
sfx/              程序化生成的音效与 BGM
tools/            资源处理与页面验证脚本
web_server.py     本地静态服务（端口 8137，禁用缓存）
启动网页版.bat    Windows 快捷启动
sw.js             Service Worker 离线缓存
```

## 玩家操作

| 操作 | 按键 |
| --- | --- |
| 移动 | W / A / S / D |
| 射击 / 开镜 | 鼠标左键 / 右键 |
| 换弹 | R |
| 切换武器 | Q / E / 1 / 2 / 3 |
| 检视 | F |
| 设置 / 切换界面风格 | S / V |

## 历史版本

桌面版（Ursina + PySide6 启动器，含局域网联机 25250 端口）保留在 Releases 的 v1.1.0 ~ v1.4.0 与 git 历史中。

## 第三方组件

- [Three.js](https://threejs.org/)（MIT License）—— `lib/` 下的本地副本。
- 界面字体 Barlow Condensed / Rajdhani（SIL Open Font License），授权文本见 `fonts/OFL-*.txt`。
