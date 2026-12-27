# Yoyoku Dataset Prep

[![下载最新版](https://img.shields.io/github/v/release/Xcpmd/yoyoku-dataset-prep?label=Release)](https://github.com/Xcpmd/yoyoku-dataset-prep/releases/latest)
![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4)
[![Windows CI](https://github.com/Xcpmd/yoyoku-dataset-prep/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Xcpmd/yoyoku-dataset-prep/actions/workflows/ci.yml)

Yoyoku Dataset Prep 是一款 Windows 桌面工具，用来准备 Stable Diffusion 的 LoRA 训练集。把图片和已有标注导入项目后，可以挑选素材、调整构图、补标签，检查没问题再导出到你用的训练工具。Yoyoku 不负责训练模型。

[下载 Windows 安装包](https://github.com/Xcpmd/yoyoku-dataset-prep/releases/latest) · [查看历史版本](https://github.com/Xcpmd/yoyoku-dataset-prep/releases) · [反馈问题](https://github.com/Xcpmd/yoyoku-dataset-prep/issues)

## 安装

在 Release 页面展开 **Assets**，下载以 `_x64-setup.exe` 结尾的 NSIS 安装包。`Source code` 是源码压缩包，不是安装程序。

应用需要 Microsoft Edge WebView2 Runtime。安装包已包含基础图像处理所需的 Python 和 Pillow；导入、裁剪、手动打标和导出不需要另外安装 Python 或下载模型。自动打标的依赖见下文。

## 快速开始

1. **新建项目。** 选择项目目录和训练模型类型。
2. **导入素材。** 可以选图片，也可以选整个文件夹。与图片同名的 `.txt` 或 `.caption` 可以一并导入。
3. **挑图、裁剪、打标。** 在图库筛选图片或核对疑似重复项。裁剪页可以批量构图；要单独调整一张图，在图库选择「在工作台编辑」。打标页可以编辑短语标签和自然语言描述。
4. **检查后导出。** 先在质检页处理缺失文件、标注、尺寸或重复项，再到导出页选格式和范围。预检通过后生成训练集。

导入时选「复制」，项目会在 `originals/` 中保存原件副本，「定位源文件」也会指向这份副本。选「引用」则继续使用外部文件；移动来源目录后，可以在图库重新连接。

## 日常操作

- **整理图片。** 用集合分组，或按原图尺寸和色阶区间的像素占比筛选。检查器能查看标注、原图属性以及亮度和 RGB 直方图。图库右键菜单可复制图片属性、加入集合、排除出训练集或移到回收区。
- **调整构图。** 在瀑布流中批量裁剪，也可以逐张旋转、翻转或指定输出尺寸。
- **整理标注。** 在提示词库里查中英对照，手动修改短语标签或整句描述。
- **管理项目。** 打开「任务」看批量操作和模型下载的进度，也可以创建项目备份或从备份恢复。

## 自动打标

在设置中下载模型并准备打标环境，再到打标页选择模型。模型下载需要访问 Hugging Face，进度和失败原因可以在「任务」中查看。已有推理环境的用户可以在设置里指定 Python 路径。

| 模型 | 输出 | 推理依赖 |
| --- | --- | --- |
| WD14 | 短语标签 | 可运行 ONNX Runtime 的 Python 环境 |
| Florence-2 base-ft | 自然语言描述 | 安装 Pillow、PyTorch、Transformers 和 einops 的 Python 环境 |

也可以连接 Ollama 或 OpenAI 兼容的视觉模型接口。使用远程接口时，参与打标的图片会发送到所选服务。

## 导出格式

| 训练端 | 导出内容 |
| --- | --- |
| Kohya `sd-scripts` | 图片、同名标注和 `dataset.toml` |
| `lora_script` | 按重复次数组织的图片目录和同名标注 |
| Hugging Face ImageFolder | 图片与 `metadata.jsonl` |

## 从源码开发

<details>
<summary>开发环境和构建命令</summary>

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

</details>

## 文档与反馈

- [项目规格](public/PROJECT_SPEC.md)
- [界面设计参考](public/apple/DESIGN.md)
- [功能验收记录](docs/ACCEPTANCE.md)
- [提交问题或功能建议](https://github.com/Xcpmd/yoyoku-dataset-prep/issues)

## 许可

仓库目前没有单独的许可证文件。可下载模型使用各自发布的许可条款。
