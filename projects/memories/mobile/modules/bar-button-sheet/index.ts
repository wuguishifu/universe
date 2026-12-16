import { requireNativeModule } from 'expo';

type SheetOptions = {
  /** The `accessibilityLabel` of the header or toolbar button it comes out of. */
  from: string;
  title: string;
  message: string;
  action: string;
  destructive: boolean;
};

/**
 * The system's action sheet, coming out of a button in a bar: on iOS 26 the button's glass grows into
 * it. React Native's own (`ActionSheetIOS`) can only point at a view, which a bar's button isn't.
 * iOS only.
 */
type BarButtonSheetModule = {
  /** Whether the action was picked, rather than the sheet dismissed. */
  show(options: SheetOptions): Promise<boolean>;
};

export const BarButtonSheet =
  requireNativeModule<BarButtonSheetModule>('BarButtonSheet');
