<div align="center">

<img src="public/images/icons/app/icon-192x192-contained.png" alt="Brew Guide" width="128" height="128" />

<h1>Brew Guide</h1>

一个管理咖啡豆库存、记录品鉴笔记与辅助冲煮的开源应用。

[![iOS IPA](https://img.shields.io/github/v/release/Somno-25/brew-guide?label=iOS%20IPA&color=525252)](https://github.com/Somno-25/brew-guide/releases/latest) [![最新正式版](https://img.shields.io/github/v/release/chuthree/brew-guide?label=Release&color=525252)](https://github.com/chuthree/brew-guide/releases/latest) [![最近提交](https://img.shields.io/github/last-commit/Somno-25/brew-guide?label=Updated&color=525252)](https://github.com/Somno-25/brew-guide/commits/main) [![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-525252)](LICENSE)

[官网](https://chu3.top/brewguide) · [下载](#使用) · [热敏豆卡](#热敏豆卡) · [使用教程](https://chu3.top/brewguide-help) · [更新日志](https://chu3.top/brewguide/changelog) · [网页版](https://coffee.chu3.top/) · [支持项目](#支持项目)

</div>

本仓库是 [chuthree/brew-guide](https://github.com/chuthree/brew-guide) 的 fork，在上游 1.7.6 的基础上增加了「热敏豆卡」：把豆库里的咖啡豆排成黑白豆卡，经蓝牙发给硕方热敏打印机直接打印。其余功能与上游保持一致。

## 状态

上游 Brew Guide 已归档，停止常规更新与维护。本 fork 在上游 1.7.6 的基础上增加了热敏豆卡，其余功能保持上游 1.7.6 的状态；已发布版本的本地功能仍可正常使用。

咖啡豆识别服务目前仍可使用，后续可用性取决于剩余服务额度。

## 功能

- **咖啡豆库存**：拍照识别咖啡豆信息，快捷扣除用量，查看库存与最佳赏味期。
- **品鉴笔记**：按豆子、时间和评分回看品鉴，用雷达图比较各项评分维度。
- **冲煮计时**：预设每段的注水方式、时间与水量，冲煮时实时查看进度。
- **热敏豆卡**：把豆库里的咖啡豆生成五款黑白豆卡，经蓝牙连接硕方热敏打印机直接打印，详见[热敏豆卡](#热敏豆卡)。

更多功能介绍见[官网](https://chu3.top/brewguide)。

## 使用

| 平台         | 使用方式                                                                                                                                                                                                                                                                                                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS / iPadOS | [![打开网页版](https://img.shields.io/badge/PWA-%E7%BD%91%E9%A1%B5%E7%89%88-525252)](https://coffee.chu3.top/) [![下载 iOS / iPadOS arm64 IPA（本 fork，未签名）](https://img.shields.io/github/v/release/Somno-25/brew-guide?label=arm64%20IPA&color=525252)](https://github.com/Somno-25/brew-guide/releases/latest)                                                        |
| Android      | [![下载 Android universal APK 最新正式版](https://img.shields.io/github/v/release/chuthree/brew-guide?label=universal%20APK&color=525252)](https://github.com/chuthree/brew-guide/releases/latest)                                                                                                                                                                            |
| macOS        | [![下载 macOS arm64 DMG 最新正式版](https://img.shields.io/github/v/release/chuthree/brew-guide?label=arm64%20DMG&color=525252)](https://github.com/chuthree/brew-guide/releases/latest) [![下载 macOS x64 DMG 最新正式版](https://img.shields.io/github/v/release/chuthree/brew-guide?label=x64%20DMG&color=525252)](https://github.com/chuthree/brew-guide/releases/latest) |
| Windows      | [![下载 Windows x64 EXE 最新正式版](https://img.shields.io/github/v/release/chuthree/brew-guide?label=x64%20EXE&color=525252)](https://github.com/chuthree/brew-guide/releases/latest)                                                                                                                                                                                        |
| Linux        | [![下载 Linux x64 AppImage 最新正式版](https://img.shields.io/github/v/release/chuthree/brew-guide?label=x64%20AppImage&color=525252)](https://github.com/chuthree/brew-guide/releases/latest)                                                                                                                                                                                |

iOS 的未签名 IPA 由 GitHub Actions 构建，需要自行签名后安装；也可以在自签工具里添加[自签源](https://raw.githubusercontent.com/Somno-25/brew-guide/source/source.json)，每次发布后自动更新。热敏豆卡只在打包的 iOS 应用里提供，网页版和 PWA 不包含。

桌面版支持 MCP，可在“设置 → 实验性功能 → MCP 连接”获取配置，供本机客户端按权限查询和管理数据。连接期间需保持应用运行。

## 热敏豆卡

把豆库里的咖啡豆（熟豆、生豆、拼配）排成 203 DPI 热敏纸的黑白豆卡，通过蓝牙发送到硕方（SUPVAN）T50、T56、T80 系列热敏打印机直接打印。卡面按 1-bit 设计，只用纯黑实线与纯黑文字，不依赖灰阶和彩色。

| 模板     | 版式                                   | 适合               |
| -------- | -------------------------------------- | ------------------ |
| 热敏豆签 | 顶栏、参数、风味、条码齐全的标准版式   | 通用               |
| 大字     | 豆名放到最大，没有外框和顶栏           | 豆罐、40×30 小标签 |
| 规格表   | 产地、处理法、品种、海拔、烘焙逐行列出 | 40×60、50×70       |
| 日期牌   | 烘焙日期放大做主视觉                   | 按日期取用的豆罐   |
| 批号牌   | 批号和 SCA 评分放大                    | 杯测样品           |

纸张尺寸为 40×30、40×60、50×70 mm，每款模板都有横版和竖版两种排布；另有 3:4、1:1、9:16 三种电子卡比例，只用于预览，不能打印。卡面字段取自 Brew Guide 里的咖啡豆信息：评分 50–100 显示为 SCA 徽章，1–5 分写入文案；风味最多显示 5 个。

使用时在咖啡豆详情里点「打印」，面板会自动搜索附近的打印机，点一台连接后即可打印。「打印校准」里可以调整浓度（1–15）、纸张类型（间隙纸 / 连续纸 / 黑标纸）、第三方纸模式和左右、上下偏移，调整结果会保存下来。打印偏淡时把浓度调到 9–11。

热敏豆卡需要 iOS 16 或更新版本。打印机的搜索、连接与出纸效果取决于具体机型和纸张，以实际使用为准。

卡面与打印协议移植自 [BeanCard](https://github.com/Somno-25/beancard-native)。

## 数据

数据默认保存在设备本地，无需注册账号。网页版和 PWA 使用 IndexedDB，移动端和桌面端应用使用 SQLite。

支持导入导出和备份，也可以自行配置 Supabase、WebDAV 或 S3，在设备之间同步数据。

## 隐私

Brew Guide 不接入广告或行为分析服务。咖啡豆和冲煮记录保存在您的设备上；使用图片识别功能时，所选图片会发送至识别服务进行处理。

完整说明见[隐私政策](https://chu3.top/brewguide/privacy)。

## 开发

基于 Next.js、React、TypeScript 和 Tailwind CSS。移动端使用 Capacitor，桌面端使用 Tauri。

使用 Node.js 24 和 pnpm 12.11.2。

```bash
pnpm install
pnpm dev
```

| 命令                                  | 用途                                                    |
| ------------------------------------- | ------------------------------------------------------- |
| `pnpm build`                          | 构建 Web 静态产物与 PWA Service Worker，输出到 `out/`。 |
| `pnpm cap:build`                      | 构建并同步至移动端工程。                                |
| `pnpm cap:ios` / `pnpm cap:android`   | 打开 iOS / Android 工程。                               |
| `pnpm tauri:dev` / `pnpm tauri:build` | 开发或构建桌面端。                                      |

移动端开发需安装 Xcode 或 Android Studio；桌面端开发需安装 Rust 1.88 或以上版本和 Tauri 对应的系统依赖。

Android 版提供 ContentProvider 接口，供其他应用经用户授权后查询和管理本机数据，详见 [接入指南](docs/android-provider.md)。

热敏豆卡的原生部分在 `ios/App/App/`：卡面模板是 `CardCanvasView.swift` 与 `InkCardViews.swift`，硕方协议和蓝牙会话是 `SupvanProtocol.swift`、`SupvanLZMA.swift` 与 `ThermalPrinterPlugin.swift`；网页面板是 `src/components/coffee-bean/Print/ThermalBeanCard.tsx`。相关的 GitHub Actions 都是手动触发：`Release unsigned iOS IPA` 构建未签名 IPA、发布 Release 并更新自签源；`Render bean card references` 把各款模板渲染成参考图，方便在没有 iOS 设备时核对版式。

## 反馈

问题和建议请提交到 [Issues](https://github.com/chuthree/brew-guide/issues)。报告问题时，请附上应用版本、使用平台和复现步骤。

本 fork 没有开启 Issues。热敏豆卡相关的问题请通过 Pull Request 提出，并附上打印机型号、纸张规格和面板里出现的提示文字。

## 相关项目

- [BeanCard](https://github.com/Somno-25/beancard-native)：独立的 iOS 豆卡应用，热敏豆卡的卡面与打印协议移植自它。
- [brew-guide-cli](https://github.com/swiftwind0405/brew-guide-cli)：社区维护的命令行工具，用于管理 Brew Guide 的 Supabase 同步数据。
  - [brew-cli](https://github.com/FabianActor/brew-cli)：较新的分支。
- [bookoo-brew](https://github.com/iamzzz774/bookoo-brew)：支持蓝牙连接 BOOKOO 咖啡秤和可选的 MT80 磨豆参数，配合 Brew Guide 管理笔记与库存。

## 支持项目

以下赞赏码属于原作者，用于支持上游项目。如果对你有所帮助，可以点的 Star 支持一下！要是能打赏一下就太好了ww (*^▽^*)

| 微信赞赏 | 支付宝 |
| :---: | :---: |
| <a href=".github/support/wechat-appreciation.webp"><img src=".github/support/wechat-appreciation.webp" alt="微信赞赏码，点击查看大图" width="240" height="240" /></a> | <a href=".github/support/alipay-support.webp"><img src=".github/support/alipay-support.webp" alt="支付宝收款码，点击查看大图" width="240" height="240" /></a> |

## 许可证

[GPL-3.0-only](LICENSE) · © 2026 [chu3](https://github.com/chuthree)。本 fork 的修改同样以 GPL-3.0-only 发布。
