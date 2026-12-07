import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';
import {
  createDriveFolder,
  deleteDriveFile,
  deleteDriveFolder,
  fetchDriveFiles,
  fetchDriveFolders,
  fetchDriveInfo,
  updateDriveFile,
  updateDriveFolder,
  uploadDriveFile,
  uploadImagesToDrive,
} from '../src/services/misskeyApi';
import { clearDriveViewCache, DriveView } from '../src/components/DriveView';
import { DriveImagePickerModal } from '../src/components/DriveImagePickerModal';
import { matchesDateFilter, sortDriveFiles } from '../src/utils/driveFilter';
import { getEffectivePlatformCapabilities } from '../src/utils/platformCapabilities';
import { ScrollToTopButton } from '../src/components/ScrollToTopButton';
import { AppProvider, useApp } from '../src/store/appStore';
import { db, type AccountRecord } from '../src/db/database';

const misskeyAccount: AccountRecord = {
  id: 1,
  name: 'テストユーザー',
  username: 'mizui',
  address: 'misskey.io',
  token: 'test-token',
  avatarurl: '',
  add_mizuna_versinon: '6.2.0',
  platform: 'misskey',
};

describe('Misskey Drive Management APIs', () => {
  beforeEach(() => {
    clearDriveViewCache();
    vi.restoreAllMocks();
  });

  it('calls drive info, folder, and file endpoints with expected payloads', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/api/drive')) {
        return new Response(JSON.stringify({ capacity: 1000, usage: 250 }), { status: 200 });
      }
      if (url.endsWith('/api/drive/folders')) {
        return new Response(
          JSON.stringify([{ id: 'folder-1', name: 'Photos', createdAt: '2026-01-01T00:00:00Z' }]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/files')) {
        return new Response(
          JSON.stringify([
            {
              id: 'file-1',
              name: 'pic.png',
              type: 'image/png',
              url: 'https://misskey.io/files/pic.png',
              size: 1024,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/folders/create')) {
        return new Response(
          JSON.stringify({ id: 'folder-2', name: 'NewDir', createdAt: '2026-01-01T00:00:00Z' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/folders/update')) {
        return new Response(
          JSON.stringify({ id: 'folder-2', name: 'RenamedDir', createdAt: '2026-01-01T00:00:00Z' }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/files/create')) {
        return new Response(
          JSON.stringify({
            id: 'file-2',
            name: 'up.png',
            type: 'image/png',
            url: 'https://misskey.io/files/up.png',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/files/update')) {
        return new Response(
          JSON.stringify({
            id: 'file-2',
            name: 'renamed.png',
            type: 'image/png',
            url: 'https://misskey.io/files/up.png',
            isSensitive: true,
          }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const info = await fetchDriveInfo(misskeyAccount);
    expect(info).toEqual({ capacity: 1000, usage: 250 });

    const folders = await fetchDriveFolders(misskeyAccount, { folderId: null });
    expect(folders).toHaveLength(1);
    expect(folders[0].name).toBe('Photos');

    const files = await fetchDriveFiles(misskeyAccount, { folderId: null });
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('pic.png');

    const createdFolder = await createDriveFolder(misskeyAccount, 'NewDir', null);
    expect(createdFolder.id).toBe('folder-2');

    const updatedFolder = await updateDriveFolder(misskeyAccount, 'folder-2', {
      name: 'RenamedDir',
    });
    expect(updatedFolder.name).toBe('RenamedDir');

    await deleteDriveFolder(misskeyAccount, 'folder-2');

    const uploaded = await uploadDriveFile(
      misskeyAccount,
      new File(['data'], 'up.png', { type: 'image/png' }),
      { folderId: 'folder-1', isSensitive: true }
    );
    expect(uploaded.id).toBe('file-2');

    const updatedFile = await updateDriveFile(misskeyAccount, 'file-2', {
      name: 'renamed.png',
      isSensitive: true,
    });
    expect(updatedFile.name).toBe('renamed.png');

    await deleteDriveFile(misskeyAccount, 'file-2');
    expect(fetchMock).toHaveBeenCalledTimes(9);
  });
});

describe('DriveView component', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await db.account.clear();
  });

  it('shows empty guidance when no Misskey account is configured', async () => {
    render(() => (
      <AppProvider>
        <DriveView />
      </AppProvider>
    ));

    expect(
      await screen.findByText('ドライブ管理を利用できる Misskey アカウントがありません。')
    ).toBeInTheDocument();
  });

  it('loads drive info, folders, files and allows folder navigation and creation', async () => {
    await db.account.add(misskeyAccount);

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (url.endsWith('/api/drive')) {
        return new Response(JSON.stringify({ capacity: 1048576, usage: 524288 }), { status: 200 });
      }
      if (url.endsWith('/api/drive/folders')) {
        if (body.folderId === 'f-1') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              id: 'f-1',
              name: '旅行写真',
              createdAt: '2026-01-01T00:00:00Z',
              foldersCount: 0,
              filesCount: 1,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/files')) {
        if (body.folderId === 'f-1') {
          return new Response(
            JSON.stringify([
              {
                id: 'img-sub',
                name: 'sub-photo.jpg',
                type: 'image/jpeg',
                url: 'https://misskey.io/files/sub-photo.jpg',
                size: 2048,
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify([
            {
              id: 'img-root',
              name: 'root-photo.png',
              type: 'image/png',
              url: 'https://misskey.io/files/root-photo.png',
              size: 4096,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/folders/create')) {
        return new Response(
          JSON.stringify({
            id: 'f-new',
            name: body.name,
            createdAt: '2026-01-02T00:00:00Z',
            foldersCount: 0,
            filesCount: 0,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => (
      <AppProvider>
        <DriveView />
      </AppProvider>
    ));

    expect(
      await screen.findByText('旅行写真', { selector: '.mizuna-gdrive-item-name' })
    ).toBeInTheDocument();
    expect(screen.getByText('root-photo.png')).toBeInTheDocument();
    expect(screen.getByText(/50%\)/)).toBeInTheDocument();

    // フォルダに入る
    fireEvent.click(screen.getByText('旅行写真', { selector: '.mizuna-gdrive-item-name' }));
    expect(await screen.findByText('sub-photo.jpg')).toBeInTheDocument();

    // マイドライブに戻る
    fireEvent.click(screen.getByRole('button', { name: 'マイドライブ' }));
    expect(await screen.findByText('root-photo.png')).toBeInTheDocument();

    // 新規メニューを開いて新規フォルダ作成
    fireEvent.click(screen.getByRole('button', { name: /新規/ }));
    expect(await screen.findByRole('menuitem', { name: /画像を加工してアップロード/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: /新しいフォルダ/ }));
    const input = await screen.findByPlaceholderText('無題のフォルダ');
    fireEvent.input(input, { target: { value: 'お気に入り' } });
    const createBtn = screen.getByRole('button', { name: '作成' });
    await waitFor(() => expect(createBtn).not.toBeDisabled());
    fireEvent.click(createBtn);

    expect(
      await screen.findByText('お気に入り', { selector: '.mizuna-gdrive-item-name' })
    ).toBeInTheDocument();

    // リスト表示への切り替え
    fireEvent.click(screen.getByRole('button', { name: 'リスト表示に切り替え' }));
    expect(await screen.findByRole('button', { name: 'グリッド表示に切り替え' })).toBeInTheDocument();
  });
});

describe('ScrollToTopButton', () => {
  it('appears after scrolling past threshold and scrolls back to top when clicked', async () => {
    await db.account.clear();
    await db.account.add(misskeyAccount);
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });

    function Harness() {
      const { isInitializing, setCurrentView } = useApp();
      return (
        <>
          <span data-testid="ready">{isInitializing() ? 'loading' : 'ready'}</span>
          <button data-testid="go-drive" onClick={() => setCurrentView('drive')}>
            go
          </button>
          <ScrollToTopButton />
        </>
      );
    }

    render(() => (
      <AppProvider>
        <Harness />
      </AppProvider>
    ));

    await waitFor(() => {
      expect(screen.getByTestId('ready')).toHaveTextContent('ready');
    });

    fireEvent.click(screen.getByTestId('go-drive'));

    expect(screen.queryByRole('button', { name: '一番上に戻る' })).toBeNull();

    Object.defineProperty(window, 'scrollY', { value: 400, configurable: true, writable: true });
    fireEvent.scroll(window);

    const btn = await screen.findByRole('button', { name: '一番上に戻る' });
    await waitFor(() => {
      expect(btn).toHaveClass('is-above-fab');
    });

    fireEvent.click(btn);
    expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));

    scrollToSpy.mockRestore();
  });

  it('hides load-more button when there are exactly 10 files and no more pages', async () => {
    await db.account.clear();
    await db.account.add(misskeyAccount);

    const tenFiles = Array.from({ length: 10 }, (_, i) => ({
      id: `f-${i + 1}`,
      name: `file-${i + 1}.png`,
      type: 'image/png',
      url: `https://misskey.io/files/file-${i + 1}.png`,
      thumbnailUrl: `https://misskey.io/files/thumb-${i + 1}.webp`,
      size: 1024,
    }));

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/api/drive')) {
        return new Response(JSON.stringify({ capacity: 1000, usage: 100 }), { status: 200 });
      }
      if (url.endsWith('/api/drive/folders')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/drive/files')) {
        return new Response(JSON.stringify(tenFiles), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => (
      <AppProvider>
        <DriveView />
      </AppProvider>
    ));

    expect(await screen.findByText('file-1.png')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'さらに読み込む' })).toBeNull();
  });

  it('displays video thumbnail in DriveView and loads <video> only after clicking play', async () => {
    await db.account.clear();
    await db.account.add(misskeyAccount);

    const videoFile = {
      id: 'vid-1',
      name: 'clip.mp4',
      type: 'video/mp4',
      url: 'https://misskey.io/files/clip.mp4',
      thumbnailUrl: 'https://misskey.io/files/clip-thumb.webp',
      size: 512000,
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/api/drive')) {
        return new Response(JSON.stringify({ capacity: 1000, usage: 100 }), { status: 200 });
      }
      if (url.endsWith('/api/drive/folders')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/drive/files')) {
        return new Response(JSON.stringify([videoFile]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => (
      <AppProvider>
        <DriveView />
      </AppProvider>
    ));

    const thumbImg = await screen.findByAltText('clip.mp4');
    expect(thumbImg).toHaveAttribute('src', 'https://misskey.io/files/clip-thumb.webp');

    // 詳細モーダルを開く（デフォルトはサムネイルのみで <video> は未読み込み）
    fireEvent.click(screen.getByText('clip.mp4'));
    const playBtn = await screen.findByRole('button', { name: '動画を再生' });
    expect(document.querySelector('video')).toBeNull();

    // 再生ボタンをクリックすると <video> の読み込み・再生が開始される
    fireEvent.click(playBtn);
    await waitFor(() => {
      const videoEl = document.querySelector('video');
      expect(videoEl).not.toBeNull();
      expect(videoEl).toHaveAttribute('src', 'https://misskey.io/files/clip.mp4');
    });
  });

  it('hides load-more button when filtering yields 0 or 1 files', async () => {
    await db.account.clear();
    await db.account.add(misskeyAccount);

    const fortyOneImages = Array.from({ length: 41 }, (_, i) => ({
      id: `img-${i + 1}`,
      name: `photo-${i + 1}.png`,
      type: 'image/png',
      url: `https://misskey.io/files/photo-${i + 1}.png`,
      thumbnailUrl: `https://misskey.io/files/thumb-${i + 1}.webp`,
      size: 1024,
    }));
    const oneVideo = {
      id: 'vid-only',
      name: 'only-video.mp4',
      type: 'video/mp4',
      url: 'https://misskey.io/files/only-video.mp4',
      thumbnailUrl: 'https://misskey.io/files/only-video-thumb.webp',
      size: 2048,
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (url.endsWith('/api/drive')) {
        return new Response(JSON.stringify({ capacity: 1000, usage: 100 }), { status: 200 });
      }
      if (url.endsWith('/api/drive/folders')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/drive/files')) {
        if (body.type === 'video/*') {
          return new Response(JSON.stringify([oneVideo]), { status: 200 });
        }
        return new Response(JSON.stringify(fortyOneImages), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => (
      <AppProvider>
        <DriveView />
      </AppProvider>
    ));

    // 初期状態（すべて）では41件以上あるため「さらに読み込む」が表示される
    expect(await screen.findByRole('button', { name: 'さらに読み込む' })).toBeInTheDocument();

    // 「書類」タブ（0件）に切り替えると「さらに読み込む」が非表示になる
    fireEvent.click(screen.getByRole('tab', { name: /書類/ }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'さらに読み込む' })).toBeNull();
    });

    // 「動画」タブ（1件のみ）に切り替えると type: 'video/*' で再取得され「さらに読み込む」が非表示になる
    fireEvent.click(screen.getByRole('tab', { name: /動画/ }));
    expect(await screen.findByText('only-video.mp4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'さらに読み込む' })).toBeNull();
  });

  it('supports folder navigation and breadcrumbs in DriveImagePickerModal', async () => {
    await db.account.clear();
    await db.account.add(misskeyAccount);

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (url.endsWith('/api/drive/folders')) {
        if (body.folderId === 'dir-1') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              id: 'dir-1',
              name: 'イラスト',
              createdAt: '2026-01-01T00:00:00Z',
              foldersCount: 0,
              filesCount: 1,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/files')) {
        if (body.folderId === 'dir-1') {
          return new Response(
            JSON.stringify([
              {
                id: 'img-in-dir',
                name: 'illust.png',
                type: 'image/png',
                url: 'https://misskey.io/files/illust.png',
                thumbnailUrl: 'https://misskey.io/files/illust-thumb.webp',
                size: 2048,
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify([
            {
              id: 'img-root',
              name: 'root.png',
              type: 'image/png',
              url: 'https://misskey.io/files/root.png',
              thumbnailUrl: 'https://misskey.io/files/root-thumb.webp',
              size: 1024,
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    function PickerHarness() {
      const { isInitializing } = useApp();
      return (
        <>
          <span data-testid="picker-ready">{isInitializing() ? 'loading' : 'ready'}</span>
          <DriveImagePickerModal
            isOpen={true}
            onClose={() => {}}
            onOpenLocalFilePicker={() => {}}
          />
        </>
      );
    }

    render(() => (
      <AppProvider>
        <PickerHarness />
      </AppProvider>
    ));

    await waitFor(() => {
      expect(screen.getByTestId('picker-ready')).toHaveTextContent('ready');
    });

    // ドライブから選択を開く
    fireEvent.click(
      await screen.findByText(/Select Uploaded Image|アップロード済みの画像から選択/)
    );

    // ルートのフォルダと画像が表示される
    const folderLabel = await screen.findByText('イラスト', {
      selector: '.mizuna-drive-picker-folder-name',
    });
    expect(folderLabel).toBeInTheDocument();
    expect(screen.getByAltText('root.png')).toBeInTheDocument();

    // フォルダに入る
    fireEvent.click(folderLabel);
    expect(await screen.findByAltText('illust.png')).toBeInTheDocument();
    expect(screen.queryByAltText('root.png')).toBeNull();

    // パンくずリストでマイドライブに戻る
    fireEvent.click(screen.getByRole('button', { name: 'マイドライブ' }));
    expect(await screen.findByAltText('root.png')).toBeInTheDocument();

    // メディア種別プルダウンで「動画」を選択できる
    const mediaTypeSelect = screen.getByLabelText('メディア種別絞り込み') as HTMLSelectElement;
    fireEvent.change(mediaTypeSelect, { target: { value: 'video' } });
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((call) => {
          const url = String(call[0]);
          const body = typeof call[1]?.body === 'string' ? JSON.parse(call[1].body) : {};
          return url.endsWith('/api/drive/files') && body.type === 'video/*';
        })
      ).toBe(true);
    });
  });

  it('filters files by date preset/custom range and folder dropdown in DriveView and DriveImagePickerModal', async () => {
    const now = new Date('2026-12-07T12:00:00Z');
    expect(
      matchesDateFilter('2026-12-07T08:00:00Z', { preset: 'today', now })
    ).toBe(true);
    expect(
      matchesDateFilter('2026-11-01T08:00:00Z', { preset: '30d', now })
    ).toBe(false);
    expect(
      matchesDateFilter('2026-12-05T10:00:00Z', {
        preset: 'custom',
        fromDate: '2026-12-04',
        toDate: '2026-12-06',
        now,
      })
    ).toBe(true);

    const sortedOldest = sortDriveFiles(
      [
        { name: 'b.png', createdAt: '2026-12-07T10:00:00Z' },
        { name: 'a.png', createdAt: '2026-01-01T00:00:00Z' },
      ],
      'oldest'
    );
    expect(sortedOldest.map((f) => f.name)).toEqual(['a.png', 'b.png']);

    await db.account.clear();
    await db.account.add(misskeyAccount);

    const recentIso = new Date().toISOString();
    const oldIso = '2020-01-01T00:00:00Z';

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (url.endsWith('/api/drive')) {
        return new Response(JSON.stringify({ capacity: 1000, usage: 100 }), { status: 200 });
      }
      if (url.endsWith('/api/drive/folders')) {
        if (body.folderId === 'f-sub') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              id: 'f-sub',
              name: 'サブフォルダ',
              createdAt: recentIso,
              foldersCount: 0,
              filesCount: 1,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/drive/files')) {
        if (body.folderId === 'f-sub') {
          return new Response(
            JSON.stringify([
              {
                id: 'sub-img',
                name: 'sub-item.png',
                type: 'image/png',
                url: 'https://misskey.io/files/sub-item.png',
                thumbnailUrl: 'https://misskey.io/files/sub-item-thumb.webp',
                createdAt: recentIso,
                size: 1024,
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify([
            {
              id: 'recent-img',
              name: 'recent.png',
              type: 'image/png',
              url: 'https://misskey.io/files/recent.png',
              thumbnailUrl: 'https://misskey.io/files/recent-thumb.webp',
              createdAt: recentIso,
              size: 1024,
            },
            {
              id: 'old-img',
              name: 'old.png',
              type: 'image/png',
              url: 'https://misskey.io/files/old.png',
              thumbnailUrl: 'https://misskey.io/files/old-thumb.webp',
              createdAt: oldIso,
              size: 1024,
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => (
      <AppProvider>
        <DriveView />
      </AppProvider>
    ));

    expect(await screen.findByText('recent.png')).toBeInTheDocument();
    expect(screen.getByText('old.png')).toBeInTheDocument();

    // 日付絞り込みで「今日」を選択すると古いファイルが非表示になる
    const dateSelect = screen.getByLabelText('日付絞り込み') as HTMLSelectElement;
    fireEvent.change(dateSelect, { target: { value: 'today' } });
    await waitFor(() => {
      expect(screen.getByText('recent.png')).toBeInTheDocument();
      expect(screen.queryByText('old.png')).toBeNull();
    });

    // フォルダ絞り込みドロップダウンでサブフォルダに移動できる
    const folderSelect = screen.getByLabelText('フォルダ絞り込み') as HTMLSelectElement;
    fireEvent.change(folderSelect, { target: { value: 'f-sub' } });
    expect(await screen.findByText('sub-item.png')).toBeInTheDocument();
  });

  it('attaches video files without WebP compression and checks platform video capabilities', async () => {
    expect(getEffectivePlatformCapabilities([misskeyAccount]).supportsVideoAttachment).toBe(true);
    expect(
      getEffectivePlatformCapabilities([
        { ...misskeyAccount, id: 2, platform: 'mastodon', address: 'mastodon.social' },
      ]).supportsVideoAttachment
    ).toBe(true);
    expect(
      getEffectivePlatformCapabilities([
        { ...misskeyAccount, id: 3, platform: 'bluesky', address: 'bsky.social' },
      ]).supportsVideoAttachment
    ).toBe(false);

    let attachedCount = 0;
    let attachedType = '';
    let hasCompressed = false;

    function VideoAttachHarness() {
      const { addAttachedFiles, attachedImages } = useApp();
      const videoFile = new File(['dummy-video-bytes'], 'movie.mp4', { type: 'video/mp4' });
      return (
        <>
          <button
            type="button"
            data-testid="attach-video-btn"
            onClick={() => addAttachedFiles([videoFile])}
          >
            attach
          </button>
          <span data-testid="attached-info">
            {(() => {
              const list = attachedImages();
              attachedCount = list.length;
              attachedType = list[0]?.file.type ?? '';
              hasCompressed = Boolean(list[0]?.compressedFile);
              return `${attachedCount}:${attachedType}:${hasCompressed}`;
            })()}
          </span>
        </>
      );
    }

    render(() => (
      <AppProvider>
        <VideoAttachHarness />
      </AppProvider>
    ));

    fireEvent.click(screen.getByTestId('attach-video-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('attached-info')).toHaveTextContent('1:video/mp4:false');
    });
  });

  it('passes per-file folderIds and skips WebP compression when uploading videos via uploadImagesToDrive', async () => {
    const capturedForms: FormData[] = [];
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      capturedForms.push(init?.body as FormData);
      return new Response(JSON.stringify({ id: `uploaded-${capturedForms.length}` }), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const videoFile1 = new File(['video-data-1'], 'clip1.mp4', { type: 'video/mp4' });
    const videoFile2 = new File(['video-data-2'], 'clip2.mp4', { type: 'video/mp4' });
    const ids = await uploadImagesToDrive(
      [videoFile1, videoFile2],
      misskeyAccount,
      undefined,
      [false, true],
      ['folder-a', 'folder-b']
    );

    expect(ids).toEqual(['uploaded-1', 'uploaded-2']);
    expect(capturedForms[0]?.get('folderId')).toBe('folder-a');
    expect(capturedForms[1]?.get('folderId')).toBe('folder-b');
    const uploadedFile = capturedForms[0]?.get('file') as File;
    expect(uploadedFile.type).toBe('video/mp4');
    expect(uploadedFile.name).toBe('clip1.mp4');
  });

  it('opens full-screen rotatable lightbox when tapping image preview in DriveView detail modal', async () => {
    await db.account.clear();
    await db.account.add(misskeyAccount);

    const imageFile = {
      id: 'img-lb-1',
      name: 'landscape.png',
      type: 'image/png',
      url: 'https://misskey.io/files/landscape.png',
      thumbnailUrl: 'https://misskey.io/files/landscape-thumb.webp',
      size: 4096,
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/api/drive')) {
        return new Response(JSON.stringify({ capacity: 1000, usage: 100 }), { status: 200 });
      }
      if (url.endsWith('/api/drive/folders')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/api/drive/files')) {
        return new Response(JSON.stringify([imageFile]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(() => (
      <AppProvider>
        <DriveView />
      </AppProvider>
    ));

    // ファイルカードをクリックして詳細モーダルを開く
    fireEvent.click(await screen.findByText('landscape.png'));
    const zoomTrigger = await screen.findByRole('button', { name: '画像を最大表示' });
    fireEvent.click(zoomTrigger);

    // 最大表示ライトボックスが開く
    const dialog = await screen.findByRole('dialog', { name: 'landscape.png' });
    expect(dialog).toBeInTheDocument();

    const rotateRight = screen.getByRole('button', { name: '右に90度回転' });
    const rotateLeft = screen.getByRole('button', { name: '左に90度回転' });

    fireEvent.click(rotateRight);
    const lightboxImg = dialog.querySelector('.mizuna-drive-lightbox-img') as HTMLImageElement;
    await waitFor(() => {
      expect(lightboxImg).toHaveStyle({ transform: 'rotate(90deg)' });
    });

    fireEvent.click(rotateLeft);
    await waitFor(() => {
      expect(lightboxImg).toHaveStyle({ transform: 'rotate(0deg)' });
    });
  });
});
