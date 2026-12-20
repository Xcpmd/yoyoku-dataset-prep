import { useRoot } from "../../app/AppProvider";
import { S } from "../../lib/strings";
import { classNames } from "../../lib/utils";
import { Icon } from "../../components/Icon";
import { Modal, Segmented, Toggle } from "../../components/ui";
import { VisionSettings } from "./VisionSettings";
import { LocalModelSettings } from "./LocalModelSettings";
import { TranslationSettings } from "./TranslationSettings";

export function HomeSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, updateSettings, appInfo } = useRoot();

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="应用设置"
        width="wide"
      >
        <div className="settings-stack">
          <LocalModelSettings active={open} />
          <VisionSettings active={open} />
          <TranslationSettings active={open} />
          <section className="settings-card">
            <h3><Icon name="sun" />{S.settings.appearance}</h3>
            <div className="theme-cards">
              {(
                [
                  ["system", S.settings.themeSystem, "system"],
                  ["light", S.settings.themeLight, "light"],
                  ["dark", S.settings.themeDark, "dark"],
                ] as const
              ).map(([value, label, swatch]) => (
                <button
                  key={value}
                  type="button"
                  className={classNames("theme-card", settings.theme === value && "active")}
                  onClick={() => void updateSettings({ theme: value })}
                >
                  <span className={`theme-swatch ${swatch}`}>
                    <span className="swatch-page" />
                    <span className="swatch-panel" />
                  </span>
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <div className="settings-row">
              <div className="settings-label">{S.settings.density}</div>
              <div className="settings-control">
                <Segmented
                  value={settings.density}
                  onChange={(value) => void updateSettings({ density: value as "comfortable" | "compact" })}
                  options={[
                    { value: "comfortable", label: S.settings.comfortable },
                    { value: "compact", label: S.settings.compact },
                  ]}
                  compact
                />
              </div>
            </div>
            {[
              [S.settings.reduceTransparency, "reduceTransparency", settings.reduceTransparency],
              [S.settings.reduceMotion, "reduceMotion", settings.reduceMotion],
              [S.settings.highContrast, "highContrast", settings.highContrast],
              [S.settings.largeText, "largeText", settings.largeText],
            ].map(([label, key, value]) => (
              <div className="settings-row" key={String(key)}>
                <div className="settings-label">{String(label)}</div>
                <div className="settings-control" style={{ maxWidth: 90 }}>
                  <Toggle
                    checked={Boolean(value)}
                    onChange={(next) => void updateSettings({ [String(key)]: next })}
                    label=""
                    ariaLabel={String(label)}
                  />
                </div>
              </div>
            ))}
          </section>

          <section className="settings-card">
            <h3><Icon name="settings" />应用信息</h3>
            <div className="info-row">
              <span className="k">版本</span>
              <span className="v mono">{appInfo?.version || "—"}</span>
            </div>
            <div className="info-row">
              <span className="k">应用数据目录</span>
              <span className="v mono">
                {appInfo?.dataDir || "—"}
              </span>
            </div>
          </section>
        </div>
      </Modal>
    </>
  );
}
