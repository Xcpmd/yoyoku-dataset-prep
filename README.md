# Yoyoku Dataset Prep

Yoyoku Dataset Prep 是一款面向 Stable Diffusion LoRA 训练集的 Windows 桌面工具。它把图片整理、裁剪、打标、质检和导出放进同一个项目，方便在训练前检查素材和标注。

## 主要功能

- **图库**　从文件或文件夹导入，支持复制原件、引用原文件、读取同名标注、分组和查重。图片检查器可查看标注、原图颜色属性以及亮度和 RGB 直方图。可按色阶区间的像素占比筛选图片，也可右键复制图片属性、加入集合、排除出训练集或移至回收区。
- **裁剪**　在瀑布流中批量构图，或进入单图编辑进行裁剪、旋转、翻转和输出尺寸调整。
- **打标**　编辑短语和自然语言描述，使用提示词库查找中英对照，也可启用 WD14 或 Florence-2 执行单图或批量打标。
- **质检与导出**　检查缺失文件、标注、尺寸与重复项，导出 Kohya `sd-scripts`、Hugging Face ImageFolder 或 `lora_script` 所需的文件结构。
- **项目与任务**　通过「任务」查看批量操作和模型下载进度，支持项目备份与恢复。

## 安装

应用提供 Windows x64 的 NSIS 安装包。可在仓库的 [Releases](https://github.com/Xcpmd/yoyoku-dataset-prep/releases) 页面查看可下载版本，也可从源码构建。应用需要 Microsoft Edge WebView2 Runtime。安装包已包含基础图像处理所需的 Python 和 Pillow。

## 快速开始

1. **新建项目**，选择项目目录和训练模型类型。
2. **导入素材**，选择复制到项目目录或引用现有文件。同名 `.txt` 或 `.caption` 可以随图片导入。
3. **裁剪与打标**，从图库选择图片并点「在工作台编辑」进入单图裁剪。保存后进入打标页检查或补充标注。
4. **质检与导出**，处理会阻塞导出的问题，选择目标格式，完成预检后生成训练集。

复制模式会在项目的 `originals/` 中保存受管理原件，「定位源文件」选中这份原件。引用模式定位外部源文件，目录迁移后可以在图库重新连接来源。

### 可选的 AI 打标

在「设置 → 模型下载」选择模型，随后在打标页选择相应模型。下载需要访问 Hugging Face，下载状态和失败信息可在「任务」中查看。

| 模型 | 输出 | 推理依赖 |
| --- | --- | --- |
| WD14 | 短语标签 | 可运行 ONNX Runtime 的 Python 环境 |
| Florence-2 base-ft | 自然语言描述 | 安装 Pillow、PyTorch、Transformers 和 einops 的 Python 环境 |

可在设置中指定 Python 路径。基础图像处理、手动打标和导出可以直接使用，无需下载模型。

## 从源码开发

项目使用 Tauri 2、React、TypeScript、Rust、SQLite 和 Pillow。Windows 开发环境需要 Node.js 20.19+（20.x）或 22.12+、Rust stable 的 MSVC 工具链、Visual Studio Build Tools 的 C++ 桌面开发组件、WebView2 Runtime，以及带 Pillow 的 Python 3.10 或更高版本。

```powershell
git clone https://github.com/Xcpmd/yoyoku-dataset-prep.git
cd yoyoku-dataset-prep
npm ci
python -m pip install Pillow
npm run tauri:dev
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动前端开发服务 |
| `npm run build` | 检查 TypeScript 并生成前端构建 |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | 运行 Rust 测试 |
| `npm run tauri:build` | 构建 Windows x64 安装包 |

安装包输出到 `src-tauri/target/release/bundle/nsis/`。首次打包时，构建脚本会下载并校验内置图像运行时。开发时可使用 `YOYOKU_PYTHON` 指定解释器。

## 文档与反馈

- [项目规格](public/PROJECT_SPEC.md)
- [界面设计参考](public/apple/DESIGN.md)
- [功能验收记录](docs/ACCEPTANCE.md)
- [提交问题或功能建议](https://github.com/Xcpmd/yoyoku-dataset-prep/issues)

## 许可

仓库目前没有单独的许可证文件。可下载模型使用各自发布的许可条款。
