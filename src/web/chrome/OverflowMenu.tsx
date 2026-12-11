import { useState, type ReactNode } from "react";
import { Menu, MenuCheckboxItem, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { returnLabel, type ReturnTarget } from "../../shared/protocol";
import { useAlerts } from "../state/useAlerts";
import { Badge, type BadgeInfo } from "./TopBar";

export type OverflowProps = {
  badge: BadgeInfo;
  /** The contract in a few characters (`contractLine`), when there is one. */
  contract?: string;
  /** Model and effort (`modelLabel`), once the session reports them. */
  model?: string;
  /** Context, limit and cost (`usageLine`). */
  usage?: string;
  /** The session's own rows and actions show; false while Claude Code starts or after the hand-over. */
  full: boolean;
  onExport?: () => void;
  exporting?: boolean;
  onHistory?: () => void;
  /** Back to the CLI or the Claude app; absent after the hand-over. */
  onBack?: () => void;
  backDisabled?: boolean;
  returnTo?: ReturnTarget;
};

/**
 * The phone bar's ⋯ menu: what the desktop bar shows (status, contract, model, usage) as read-only rows,
 * then Alerts and the bar's actions. Modal, over a scrim below the bar.
 */
export function OverflowMenu(props: OverflowProps) {
  const [open, setOpen] = useState(false);
  const alerts = useAlerts();
  const info: [string, ReactNode][] = [["Status", <Badge key="b" {...props.badge} />]];
  if (props.full && props.contract) info.push(["Contract", props.contract]);
  if (props.full && props.model) info.push(["Model", props.model]);
  if (props.full && props.usage) info.push(["Usage", props.usage]);
  const run = (value: string) => {
    if (value === "export") props.onExport?.();
    else if (value === "history") props.onHistory?.();
    else if (value === "back") props.onBack?.();
  };
  return (
    <>
      {open && <div className="bar-more-scrim" aria-hidden="true" />}
      <Menu
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (o) alerts.refresh();
        }}
        modal
        // The browser's permission prompt takes focus: the menu must not close under it.
        dismissible={!alerts.asking}
        onAction={run}
      >
        <MenuTrigger className="bar-more" aria-label="More">
          ⋯
        </MenuTrigger>
        <MenuContent className="bar-more-menu" side="bottom" align="end" sideOffset={4}>
          {info.map(([label, value]) => (
            <MenuGroup key={label} className="bar-more-info">
              <MenuGroupLabel className="bar-more-row">
                {label}
                <span className="bar-more-val">{value}</span>
              </MenuGroupLabel>
            </MenuGroup>
          ))}
          {props.full && (
            <MenuCheckboxItem
              className="bar-more-row"
              value="alerts"
              aria-label="Alerts"
              checked={alerts.on}
              closeOnSelect={false}
              onCheckedChange={(on) => void alerts.toggleAll(on)}
            >
              Alerts
              <span className="bar-more-val">{alerts.on ? "on" : "off"}</span>
            </MenuCheckboxItem>
          )}
          {props.onExport && (
            <MenuItem className="bar-more-row" value="export" disabled={props.exporting}>
              {props.exporting ? "⇩ Exporting…" : "⇩ Export"}
            </MenuItem>
          )}
          {props.onHistory && props.full && (
            <MenuItem className="bar-more-row" value="history">
              ☰ History
            </MenuItem>
          )}
          {props.onBack && (
            <MenuItem className="bar-more-row" value="back" disabled={props.backDisabled}>
              ⟲ Back to {returnLabel(props.returnTo)}
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
    </>
  );
}
