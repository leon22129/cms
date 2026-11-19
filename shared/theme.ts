export const themePreferences = ['system', 'light', 'dark', 'slate', 'black', 'grey'] as const;
export type ThemePreference = (typeof themePreferences)[number];
export const themeLabels: Record<ThemePreference, string> = {
  system: 'System default',
  light: 'Light',
  dark: 'Dark',
  slate: 'Slate',
  black: 'Black',
  grey: 'Dark Grey',
};
