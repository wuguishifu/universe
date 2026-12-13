import { DarkTheme, DefaultTheme, type Theme } from 'expo-router';
import { useColorScheme } from 'react-native';

/** Neutral, like memories-web's palette, light or dark with the system setting. */
export function useColors() {
  return useColorScheme() === 'dark' ? darkColors : lightColors;
}

export type Colors = typeof lightColors;

/**
 * The navigators' theme, so their own surfaces (headers, and screen backgrounds shown during
 * transitions) follow the device instead of defaulting to light.
 */
export function useNavigationTheme(): Theme {
  const dark = useColorScheme() === 'dark';
  const base = dark ? DarkTheme : DefaultTheme;
  const colors = dark ? darkColors : lightColors;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.text,
      background: colors.background,
      card: colors.background,
      text: colors.text,
      border: colors.border,
    },
  };
}

const lightColors = {
  background: '#ffffff',
  /** Fields, tiles waiting for their image. */
  surface: '#f5f5f5',
  text: '#0a0a0a',
  muted: '#737373',
  border: '#e5e5e5',
  /** A filled button, and what's on it. */
  primary: '#171717',
  onPrimary: '#fafafa',
  danger: '#dc2626',
};

const darkColors: Colors = {
  background: '#0a0a0a',
  surface: '#1c1c1c',
  text: '#fafafa',
  muted: '#a3a3a3',
  border: '#262626',
  primary: '#fafafa',
  onPrimary: '#171717',
  danger: '#f87171',
};

/** What's behind an item opened full screen, in either scheme. */
export const VIEWER_BACKGROUND = '#000000';
