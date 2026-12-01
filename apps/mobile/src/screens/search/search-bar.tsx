import type { Ref } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { IconButton } from "@/components/ui";
import { Radius, Spacing, Type } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { SEARCH_PLACEHOLDER } from "@/lib/place-format";

/**
 * The search bar at the top of search (design guide §3 search field,
 * `map.html` 2 and 3): Back, the field, Clear. While typing it is the
 * 2 dp ink-outlined field; over results it sits flat on `surfaceLow`.
 * The keyboard's action key searches.
 */
export function SearchBar({
  ref,
  value,
  onChangeText,
  onSubmit,
  onBack,
  onClear,
  onFocus,
  editing,
  autoFocus,
}: {
  ref?: Ref<TextInput>;
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
  onBack: () => void;
  onClear: () => void;
  onFocus: () => void;
  editing: boolean;
  autoFocus: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.bar,
        editing
          ? { borderWidth: 2, borderColor: theme.onSurface, minHeight: 60 }
          : { backgroundColor: theme.surfaceLow },
      ]}
    >
      <IconButton
        icon="arrow_back"
        color="onSurface"
        accessibilityLabel="Back"
        onPress={onBack}
      />
      <TextInput
        ref={ref}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        onFocus={onFocus}
        autoFocus={autoFocus}
        placeholder={SEARCH_PLACEHOLDER}
        placeholderTextColor={theme.muted}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel="Search for a place"
        cursorColor={theme.you}
        selectionColor={theme.youSoft}
        style={[
          styles.input,
          value ? Type.label : Type.body,
          { color: theme.onSurface },
        ]}
      />
      {value.length > 0 ? (
        <IconButton
          icon="close"
          color="onSurface"
          accessibilityLabel="Clear search"
          onPress={onClear}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 56,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.one,
  },
  input: {
    flex: 1,
    minHeight: 48,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
  },
});
