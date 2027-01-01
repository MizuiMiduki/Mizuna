import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { applyColorVisionPresetClass, applyThemeAndMode, isNewYearSanganichiJst } from '../src/utils/theme';
import { DEFAULT_USER_SETTINGS, db, type SettingRecord } from '../src/db/database';

describe('theme utilities', () => {
  beforeEach(async () => {
    await db.open();
    await db.setting.clear();
    await db.setting.put({ ...DEFAULT_USER_SETTINGS, id: 1 });
  });

  describe('applyThemeAndMode', () => {
    it('is_darkmode が 1 (無効) の場合 light モードが適用されること', async () => {
      const settings: SettingRecord = {
        ...DEFAULT_USER_SETTINGS,
        id: 1,
        is_darkmode: 1,
      };

      await applyThemeAndMode(settings);
      expect(document.body.classList.contains('light')).toBe(true);
      expect(document.body.classList.contains('dark')).toBe(false);
    });

    it('is_darkmode が 3 (有効) の場合 dark モードが適用されること', async () => {
      const settings: SettingRecord = {
        ...DEFAULT_USER_SETTINGS,
        id: 1,
        is_darkmode: 3,
      };

      await applyThemeAndMode(settings);
      expect(document.body.classList.contains('dark')).toBe(true);
      expect(document.body.classList.contains('light')).toBe(false);
    });

    it('アイコン非表示設定またはテーマ抽出無効時はデフォルトのテーマ変数が適用されること', async () => {
      const settings: SettingRecord = {
        ...DEFAULT_USER_SETTINGS,
        id: 1,
        is_darkmode: 1,
        is_visible_icon: false,
        is_pick_theme_color: false,
      };

      await applyThemeAndMode(settings);
      expect(document.documentElement.style.getPropertyValue('--main_color')).toBe('lightblue');
      expect(document.documentElement.style.getPropertyValue('--background_color')).toBe('#f8fafe');
    });

    it('手動テーマカラーの全体共通・アカウントごと設定が正しく適用されること', async () => {
      const globalSettings: SettingRecord = {
        ...DEFAULT_USER_SETTINGS,
        id: 1,
        is_darkmode: 1,
        is_pick_theme_color: false,
        theme_color_scope: 'global',
        custom_theme_color: '#7b1fa2',
      };

      await applyThemeAndMode(globalSettings, undefined, undefined, '#e65100');
      expect(document.documentElement.style.getPropertyValue('--main_color')).toBe('#7b1fa2');

      const perAccountSettings: SettingRecord = {
        ...globalSettings,
        theme_color_scope: 'per_account',
      };

      await applyThemeAndMode(perAccountSettings, undefined, undefined, '#e65100');
      expect(document.documentElement.style.getPropertyValue('--main_color')).toBe('#e65100');
    });

    it('色覚サポートプリセットがアイコンカラー抽出設定と併用してDOMクラスへ反映されること', async () => {
      const settings: SettingRecord = {
        ...DEFAULT_USER_SETTINGS,
        id: 1,
        is_pick_theme_color: true,
        color_vision_preset: 'red_green',
      };

      await applyThemeAndMode(settings);
      expect(document.documentElement.classList.contains('cv-preset-red-green')).toBe(true);
      expect(document.body.classList.contains('cv-preset-red-green')).toBe(true);

      applyColorVisionPresetClass('blue_yellow');
      expect(document.documentElement.classList.contains('cv-preset-red-green')).toBe(false);
      expect(document.documentElement.classList.contains('cv-preset-blue-yellow')).toBe(true);

      applyColorVisionPresetClass('none');
      expect(document.documentElement.classList.contains('cv-preset-blue-yellow')).toBe(false);
    });
  });

  describe('isNewYearSanganichiJst', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('日本時間の1月1日〜1月3日のみ true を返し、それ以外は false を返すこと', () => {
      // 2026-12-31 23:59:59 JST (= 2026-12-31 14:59:59 UTC)
      expect(isNewYearSanganichiJst(new Date('2026-12-31T14:59:59Z'))).toBe(false);
      // 2027-01-01 00:00:00 JST (= 2026-12-31 15:00:00 UTC)
      expect(isNewYearSanganichiJst(new Date('2026-12-31T15:00:00Z'))).toBe(true);
      // 2027-01-03 23:59:59 JST (= 2027-01-03 14:59:59 UTC)
      expect(isNewYearSanganichiJst(new Date('2027-01-03T14:59:59Z'))).toBe(true);
      // 2027-01-04 00:00:00 JST (= 2027-01-03 15:00:00 UTC)
      expect(isNewYearSanganichiJst(new Date('2027-01-03T15:00:00Z'))).toBe(false);
    });

    it('三が日の間は applyThemeAndMode が mizuna-newyear クラスを付与し、期間外では外すこと', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2027-01-01T09:00:00+09:00'));

      await applyThemeAndMode({ ...DEFAULT_USER_SETTINGS, id: 1, is_darkmode: 1 });
      expect(document.documentElement.classList.contains('mizuna-newyear')).toBe(true);
      expect(document.body.classList.contains('mizuna-newyear')).toBe(true);

      vi.setSystemTime(new Date('2027-01-04T00:00:00+09:00'));
      await applyThemeAndMode({ ...DEFAULT_USER_SETTINGS, id: 1, is_darkmode: 1 });
      expect(document.documentElement.classList.contains('mizuna-newyear')).toBe(false);
      expect(document.body.classList.contains('mizuna-newyear')).toBe(false);
    });
  });

  describe('isNewYearSanganichiJst', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('日本時間の1月1日〜1月3日のみ true を返し、それ以外は false を返すこと', () => {
      // 2026-12-31 23:59:59 JST (= 2026-12-31 14:59:59 UTC)
      expect(isNewYearSanganichiJst(new Date('2026-12-31T14:59:59Z'))).toBe(false);
      // 2027-01-01 00:00:00 JST (= 2026-12-31 15:00:00 UTC)
      expect(isNewYearSanganichiJst(new Date('2026-12-31T15:00:00Z'))).toBe(true);
      // 2027-01-03 23:59:59 JST (= 2027-01-03 14:59:59 UTC)
      expect(isNewYearSanganichiJst(new Date('2027-01-03T14:59:59Z'))).toBe(true);
      // 2027-01-04 00:00:00 JST (= 2027-01-03 15:00:00 UTC)
      expect(isNewYearSanganichiJst(new Date('2027-01-03T15:00:00Z'))).toBe(false);
    });

    it('三が日の間は applyThemeAndMode が mizuna-newyear クラスを付与し、期間外では外すこと', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2027-01-01T09:00:00+09:00'));

      await applyThemeAndMode({ ...DEFAULT_USER_SETTINGS, id: 1, is_darkmode: 1 });
      expect(document.documentElement.classList.contains('mizuna-newyear')).toBe(true);
      expect(document.body.classList.contains('mizuna-newyear')).toBe(true);

      vi.setSystemTime(new Date('2027-01-04T00:00:00+09:00'));
      await applyThemeAndMode({ ...DEFAULT_USER_SETTINGS, id: 1, is_darkmode: 1 });
      expect(document.documentElement.classList.contains('mizuna-newyear')).toBe(false);
      expect(document.body.classList.contains('mizuna-newyear')).toBe(false);
    });
  });
});
