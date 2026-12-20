import type { ReactNode, Ref } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { classNames } from "../../lib/utils";

export function SettingsDisclosure({ title, icon, detail, children, className, ref }: {
  title: string;
  icon?: IconName;
  detail?: string;
  children: ReactNode;
  className?: string;
  ref?: Ref<HTMLDetailsElement>;
}) {
  return (
    <details ref={ref} className={classNames("settings-disclosure", className)}>
      <summary>
        <Icon name="chevron-right" className="sm disclosure-chevron" />
        {icon ? <Icon name={icon} /> : null}
        <span>{title}</span>
        {detail ? <span className="settings-disclosure-detail">{detail}</span> : null}
      </summary>
      <div className="settings-disclosure-content">{children}</div>
    </details>
  );
}
