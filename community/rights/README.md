# CueSky 运行端授权核对

自有运行端采用 [MPL 2.0](../../LICENSE)，分发时按许可证向接收者说明如何获取对应源码。参见[范围与源码](../../NOTICE.txt)、[内容许可](../../CONTENT.md)和[第三方署名](credits.txt)。网站的 /credits.txt 还包含构建时汇总的依赖许可。

发行镜像基于固定摘要的 Node.js 24 Bookworm Slim。Node、Debian 组件保留原许可。镜像内包含 /usr/share/doc，发行页提供每种架构的 SPDX 清单。根据清单中的包名和版本可在 [Debian 源码库](https://sources.debian.org/) 和 [Node.js 源码库](https://github.com/nodejs/node) 查找上游源码。

维护者使用 Node.js 24 执行 `npm ci`、`npm run build`、`npm run check`。核对依赖版本、公开文件清单、署名和资产校验值。发布前分别检查源程序、网页和镜像，授权记录由发布者另存，自动检查不能代替权属确认。
