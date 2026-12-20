import { useEffect, useRef, useState } from "react";
import { useProject } from "../../app/ProjectContext";
import { IconButton } from "../../components/ui";
import { S } from "../../lib/strings";
import { copyText } from "../../lib/utils";
import { RegexTester } from "./RegexTester";
import { regexSyntax, type RegexSample } from "./regexSyntax";
import { SettingsDisclosure } from "./SettingsDisclosure";

const filenameTemplate = "[{{artist: str}}] {{id: int}}.png";
const tagTemplate = "artist: {{artist}}\nid: {{id}}";
const filenameSample: RegexSample = {
  pattern: String.raw`^\[(?P<artist>[^\]]+)\] (?P<id>[0-9]+)\.png$`,
  target: "[青山] 0042.png",
  expected: "artist = 青山；id = 0042",
};
const replacementSample: RegexSample = {
  pattern: String.raw`^artist:\s*(?P<name>.+)$`,
  target: "artist: 青山",
  expected: "by 青山",
  replacement: "by {{name}}",
};

export function RegexGuide() {
  const { notify } = useProject();
  const tester = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<{ id: number; example: RegexSample }>();

  useEffect(() => {
    if (!loaded) return;
    tester.current?.scrollIntoView({ block: "start" });
    tester.current?.querySelector<HTMLTextAreaElement>("[data-regex-pattern]")?.focus({ preventScroll: true });
  }, [loaded]);

  const copy = async (value: string) => {
    const ok = await copyText(value);
    notify({ tone: ok ? "success" : "danger", message: ok ? "已复制示例" : S.errors.clipboard });
  };

  const example = (sample: RegexSample, label: string) => (
    <div className="regex-guide-example">
      <dl>
        <div><dt>表达式</dt><dd><code>{sample.pattern}</code></dd></div>
        <div><dt>输入</dt><dd><code>{JSON.stringify(sample.target)}</code></dd></div>
        {sample.replacement !== undefined ? <div><dt>替换为</dt><dd><code>{sample.replacement}</code></dd></div> : null}
        <div><dt>结果</dt><dd>{sample.expected}</dd></div>
      </dl>
      <div className="regex-example-actions">
        <IconButton icon="copy" size="sm" label={`复制${label}表达式`} onClick={() => void copy(sample.pattern)} />
        <IconButton
          icon="arrow-up"
          size="sm"
          label={`载入${label}样例到试验器`}
          onClick={() => setLoaded((prev) => ({ id: (prev?.id ?? 0) + 1, example: sample }))}
        />
      </div>
    </div>
  );

  const templateExample = (label: string, value: string) => (
    <div className="regex-guide-example">
      <div className="regex-template-example">
        <span className="label">{label}</span>
        <code>{value}</code>
      </div>
      <IconButton icon="copy" size="sm" label={`复制${label}`} onClick={() => void copy(value)} />
    </div>
  );

  return (
    <SettingsDisclosure title="正则使用指南" icon="file" className="regex-guide">
      <div ref={tester} className="regex-tester-anchor">
        <RegexTester key={loaded?.id ?? 0} sample={loaded?.example} />
      </div>
      <div className="regex-reference">
        <h4>语法参考</h4>
        <p>直接输入表达式，不加 Python 的 <code>r&quot;…&quot;</code>，也不加成对的斜杠。语法向 Python <code>re</code> 靠拢，但不完全等同：例如 <code>(?a)</code> 不可用，<code>$</code> 的末尾换行行为也不同。</p>
        {regexSyntax.map(({ title, entries }) => (
          <SettingsDisclosure key={title} title={title} className="regex-syntax-group">
            <ul className="regex-syntax-list">
              {entries.map(({ syntax, title, description, sample }) => (
                <li key={syntax}>
                  <h5><code>{syntax}</code><span>{title}</span></h5>
                  <p>{description}</p>
                  {example(sample, `「${title}」`)}
                </li>
              ))}
            </ul>
          </SettingsDisclosure>
        ))}
        <SettingsDisclosure title="在项目中使用">
          <div className="regex-workflows">
            <section>
              <h5>搜索与组合筛选</h5>
              <p>搜索栏的 <code>.*</code> 启用正则，<code>Aa</code> 控制大小写。组合筛选的「匹配正则」默认忽略大小写；标签按单个标签匹配。</p>
            </section>
            <section>
              <h5>从文件名提取标签</h5>
              <p>批量编辑的「从文件名添加标签」支持文件名模板和原生正则。模板里 <code>str</code> 提取文本，<code>int</code> 提取数字并保留前导零；原生正则默认区分大小写。</p>
              {templateExample("文件名模板", filenameTemplate)}
              {example(filenameSample, "文件名捕获")}
              <p>标签模板每行生成一个标签。<code>{"{{artist}}"}</code> 引用命名组，<code>{"{{1}}"}</code> 引用第一个捕获组，<code>{"{{0}}"}</code> 引用整个匹配。未命中会跳过。</p>
              {templateExample("标签模板", tagTemplate)}
            </section>
            <section>
              <h5>替换或删除标签</h5>
              <p>「正则替换标签」在每个标签内替换所有非重叠匹配。「正则删除标签」删除匹配的整个标签。两者默认区分大小写。试验器的空替换只删除命中的片段，不等于删除整条标签。</p>
              <p>替换文字沿用应用的 <code>{"{{名称}}"}</code>、<code>{"{{1}}"}</code> 模板，不使用 Python 的 <code>{String.raw`\g<名称>`}</code>。引用未参与匹配的捕获组会报错。正式应用前可核对批量预览，试验器不会修改项目。</p>
              {example(replacementSample, "替换标签")}
            </section>
          </div>
        </SettingsDisclosure>
      </div>
    </SettingsDisclosure>
  );
}
