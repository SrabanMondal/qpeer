import {
  Text as ComposeText,
  DropdownMenu,
  DropdownMenuItem,
  HorizontalDivider,
  Host,
  RNHostView,
} from "@expo/ui/jetpack-compose";
import {
  type ReactElement,
  type Ref,
  useImperativeHandle,
  useState,
} from "react";

import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { useIsDark, useTheme } from "@/hooks/use-theme";

/** Shadow under the menu popup, dp (M3 level 3 is 6 dp; menus float). */
const MENU_ELEVATION = 6;

export type MenuItem = {
  label: string;
  onPress: () => void;
  /** Destructive actions ("Close for the day") are drawn in `error`. */
  destructive?: boolean;
  disabled?: boolean;
  /** The current choice in a single-choice menu (drawn with a check). */
  selected?: boolean;
};

export type OverflowMenuHandle = {
  /** Opens the menu at its ⋮ anchor (e.g. from a row's long-press). */
  open: () => void;
};

/**
 * An M3 menu anchored to a ⋮ icon button (Jetpack Compose `DropdownMenu`
 * from `@expo/ui`, stable API), design guide §3: `surfaceHigh` with a
 * shadow, 48 dp items
 * named by their result, destructive items last, in `error`, after a
 * divider. Picking an item closes the menu, then runs it. For rare actions
 * in a top app bar or on a list row.
 */
export function OverflowMenu({
  items,
  accessibilityLabel,
  disabled = false,
  trigger,
  ref,
}: {
  items: readonly MenuItem[];
  /** Spoken label of the ⋮ button, e.g. "More actions for #14". */
  accessibilityLabel: string;
  disabled?: boolean;
  /**
   * A different anchor than the ⋮ icon button (e.g. "Sort: Distance"); it
   * must call `open` when pressed and carry its own label.
   */
  trigger?: (open: () => void) => ReactElement;
  ref?: Ref<OverflowMenuHandle>;
}) {
  const theme = useTheme();
  const dark = useIsDark();
  const [open, setOpen] = useState(false);
  // Destructive items go last, after a divider (design guide §3).
  const ordered = [
    ...items.filter((i) => !i.destructive),
    ...items.filter((i) => i.destructive),
  ];

  useImperativeHandle(
    ref,
    () => ({
      open: () => {
        if (!disabled) setOpen(true);
      },
    }),
    [disabled],
  );

  return (
    <Host matchContents colorScheme={dark ? "dark" : "light"}>
      <DropdownMenu
        expanded={open}
        onDismissRequest={() => setOpen(false)}
        // A raised container in both themes (phone review 2026-12-06: on
        // `surface` the menu had no edge against the screen).
        color={theme.surfaceHigh}
        shadowElevation={MENU_ELEVATION}
        // Unclipped popups stay attached to their anchor near the screen's
        // bottom edge (edge to edge).
        properties={{ clippingEnabled: false }}
      >
        <DropdownMenu.Trigger>
          <RNHostView matchContents>
            {trigger ? (
              trigger(() => {
                if (!disabled) setOpen(true);
              })
            ) : (
              <IconButton
                icon="more_vert"
                accessibilityLabel={accessibilityLabel}
                disabled={disabled}
                onPress={() => setOpen(true)}
              />
            )}
          </RNHostView>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {ordered.map((item, i) => {
            const color = item.destructive ? theme.error : theme.onSurface;
            const divider =
              item.destructive && i > 0 && !ordered[i - 1].destructive;
            return [
              divider ? (
                <HorizontalDivider
                  key={`divider-${item.label}`}
                  color={theme.outline}
                />
              ) : null,
              <DropdownMenuItem
                key={item.label}
                enabled={!item.disabled}
                elementColors={{ textColor: color }}
                onClick={() => {
                  setOpen(false);
                  item.onPress();
                }}
              >
                <DropdownMenuItem.Text>
                  <ComposeText
                    color={color}
                    style={{ typography: "bodyLarge" }}
                  >
                    {item.label}
                  </ComposeText>
                </DropdownMenuItem.Text>
                {item.selected ? (
                  <DropdownMenuItem.TrailingIcon>
                    <RNHostView matchContents>
                      <Icon name="check" color="muted" />
                    </RNHostView>
                  </DropdownMenuItem.TrailingIcon>
                ) : null}
              </DropdownMenuItem>,
            ];
          })}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  );
}
