import {
  ApartmentOutlined,
  AppstoreOutlined,
  ArrowLeftOutlined,
  ArrowRightOutlined,
  SafetyCertificateOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  FireOutlined,
  FolderOpenOutlined,
  GlobalOutlined,
  ReloadOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  App as AntdApp,
  AutoComplete,
  Breadcrumb,
  Button,
  Input,
  Layout,
  Menu,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { InputRef } from 'antd';
import type { MenuProps } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildDataIndex,
  createEmptyPack,
  getCollectionCount,
  getEntityText,
  getViewLabel,
  PACK_FILES,
  STEP3C_KEYS,
} from './data/formatters';
import {
  collectDroppedFiles,
  fetchCorePackFromServer,
  parseUploadedFiles,
  type UploadedFileEntry,
} from './data/loader';
import type {
  NavHistoryEntry,
  PackData,
  SingleFileState,
  SkillFeatureTagKey,
  SourceMode,
  Step3cCollectionKey,
  ViewKey,
} from './types';
import { CertificationsView } from './views/CertificationsView';
import { CombatSkillsView } from './views/CombatSkillsView';
import { GenericCollectionView, LocaleView, SingleFileView } from './views/GenericViews';
import { JobsView } from './views/JobsView';
import { OverviewView } from './views/OverviewView';
import { StatusesView } from './views/StatusesView';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

function isStep3cKey(key: ViewKey): key is Step3cCollectionKey {
  return (STEP3C_KEYS as readonly string[]).includes(key);
}

export function App() {
  const { message } = AntdApp.useApp();

  const [sourceMode, setSourceMode] = useState<SourceMode>('loading');
  const [sourceLabel, setSourceLabel] = useState('加载中…');
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [pack, setPack] = useState<PackData>(createEmptyPack);
  const [loading, setLoading] = useState(true);

  const [activeView, setActiveView] = useState<ViewKey>('overview');
  const [selectedIds, setSelectedIds] = useState<Partial<Record<ViewKey, string>>>({});
  const [detailMode, setDetailMode] = useState<'readable' | 'json'>('readable');

  const [jobRaceFilter, setJobRaceFilter] = useState<string>('all');
  const [skillFeatureTags, setSkillFeatureTags] = useState<SkillFeatureTagKey[]>([]);
  const [singleFile, setSingleFile] = useState<SingleFileState | null>(null);

  const [history, setHistory] = useState<NavHistoryEntry[]>([{ view: 'overview', id: null }]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const [searchValue, setSearchValue] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const searchInputRef = useRef<InputRef>(null);
  const dirInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const index = useMemo(() => buildDataIndex(pack), [pack]);

  const pushNav = useCallback((view: ViewKey, id: string | null) => {
    setHistory((prev) => {
      const current = prev[historyIndex];
      if (current && current.view === view && current.id === id) return prev;
      const sliced = prev.slice(0, historyIndex + 1);
      const next = [...sliced, { view, id }];
      return next.length > 60 ? next.slice(next.length - 60) : next;
    });
    setHistoryIndex((prev) => {
      const current = history[prev];
      if (current && current.view === view && current.id === id) return prev;
      return Math.min(prev + 1, 59);
    });
  }, [history, historyIndex]);

  const navigateTo = useCallback(
    (view: ViewKey, id?: string | null, opts?: { skipHistory?: boolean }) => {
      setActiveView(view);
      let effectiveId = selectedIds[view] ?? null;
      if (id !== undefined) {
        effectiveId = id;
        if (id !== null) {
          setSelectedIds((prev) => ({ ...prev, [view]: id }));
        }
      }
      if (!opts?.skipHistory) {
        pushNav(view, effectiveId);
      }
    },
    [selectedIds, pushNav],
  );

  const handleSelectInView = useCallback(
    (view: ViewKey, id: string) => {
      setSelectedIds((prev) => ({ ...prev, [view]: id }));
      pushNav(view, id);
    },
    [pushNav],
  );

  const jumpToEntity = useCallback(
    (id: string) => {
      if (index.raceMap.has(id)) {
        setJobRaceFilter(id);
        const raceJobs = index.jobsByRace.get(id) ?? [];
        const starter = raceJobs.find((j) => j.tier === 0) ?? raceJobs[0];
        navigateTo('jobs', starter?.id ?? null);
        return;
      }
      const colKey = index.collectionById.get(id);
      if (colKey) {
        if (colKey === 'jobs') {
          const job = index.jobMap.get(id);
          if (job && jobRaceFilter !== 'all' && jobRaceFilter !== job.raceId) {
            setJobRaceFilter(job.raceId);
          }
        }
        navigateTo(colKey, id);
        return;
      }
      message.warning(`未在当前数据包中找到实体：${id}`);
    },
    [index, jobRaceFilter, navigateTo, message],
  );

  const goBack = useCallback(() => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    const entry = history[nextIdx];
    if (!entry) return;
    setHistoryIndex(nextIdx);
    navigateTo(entry.view, entry.id, { skipHistory: true });
  }, [history, historyIndex, navigateTo]);

  const goForward = useCallback(() => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    const entry = history[nextIdx];
    if (!entry) return;
    setHistoryIndex(nextIdx);
    navigateTo(entry.view, entry.id, { skipHistory: true });
  }, [history, historyIndex, navigateTo]);

  const loadServerData = useCallback(
    async (isReload: boolean) => {
      if (window.location.protocol === 'file:') {
        setSourceMode('offline');
        setSourceLabel('本地文件模式（请选择 packs/core 目录或拖入 JSON）');
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const { pack: nextPack, loadedCount } = await fetchCorePackFromServer();
        const now = new Date();
        setPack(nextPack);
        setSourceMode('server');
        setSourceLabel(`${window.location.origin}/packs/core`);
        setLoadedAt(now);
        setSelectedIds((prev) => ({
          jobs: prev.jobs ?? nextPack.jobs[0]?.id,
          combatSkills: prev.combatSkills ?? nextPack.combatSkills[0]?.id,
          statuses: prev.statuses ?? nextPack.statuses[0]?.id,
          certifications: prev.certifications ?? nextPack.certifications[0]?.id,
          ...prev,
        }));
        if (isReload) {
          message.success(
            `已刷新全部 ${loadedCount} 份核心 JSON（${now.toLocaleTimeString('zh-CN', { hour12: false })}）`,
          );
        }
      } catch {
        setSourceMode('offline');
        setSourceLabel('未连接本地服务（可点击「选目录」或拖放 JSON）');
        if (isReload) {
          message.warning('未能连接 /packs/core/ 服务，请确认 bun run viewer 正在运行');
        }
      } finally {
        setLoading(false);
      }
    },
    [message],
  );

  useEffect(() => {
    void loadServerData(false);
  }, [loadServerData]);

  const handleUploadedEntries = useCallback(
    async (entries: UploadedFileEntry[]) => {
      const result = await parseUploadedFiles(entries, pack);
      if (result.kind === 'error') {
        message.error(result.message);
        return;
      }
      if (result.kind === 'singleFile') {
        setSingleFile(result.singleFile);
        setSourceMode((prev) => (prev === 'offline' ? 'file-only' : prev));
        navigateTo('singleFile', null);
        message.success(`已打开单文件预览：${result.singleFile.name}`);
        return;
      }
      const now = new Date();
      setPack(result.pack);
      setSourceMode('local');
      setSourceLabel(`本地目录 (${result.okCount} / ${PACK_FILES.length} 份文件)`);
      setLoadedAt(now);
      setSelectedIds({
        jobs: result.pack.jobs[0]?.id,
        combatSkills: result.pack.combatSkills[0]?.id,
        statuses: result.pack.statuses[0]?.id,
        certifications: result.pack.certifications[0]?.id,
      });
      message.success(
        `已加载 ${result.okCount} 份本地核心数据${result.errors.length ? `（${result.errors.length} 份解析失败）` : ''}`,
      );
    },
    [pack, message, navigateTo],
  );

  // Global keyboard shortcuts: `/` focus search, Alt+Left / Alt+Right history
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const active = document.activeElement;
      const isTyping =
        active instanceof HTMLElement &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable);

      if (event.key === '/' && !isTyping && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        searchInputRef.current?.focus({ cursor: 'all' });
        return;
      }
      if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        goBack();
        return;
      }
      if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault();
        goForward();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goBack, goForward]);

  // Global drag & drop
  useEffect(() => {
    const onDragEnter = (e: DragEvent): void => {
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragging(true);
    };
    const onDragOver = (e: DragEvent): void => {
      e.preventDefault();
    };
    const onDragLeave = (): void => {
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDragging(false);
    };
    const onDrop = (e: DragEvent): void => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDragging(false);
      if (!e.dataTransfer) return;
      void collectDroppedFiles(e.dataTransfer).then(handleUploadedEntries);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleUploadedEntries]);

  // Global search AutoComplete grouped options
  const searchOptions = useMemo(() => {
    const q = searchValue.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored = index.searchEntries
      .filter((entry) => tokens.every((t) => entry.haystack.includes(t)))
      .map((entry) => {
        let score = 0;
        if (entry.name.toLowerCase() === q || entry.id.toLowerCase() === q) score += 100;
        else if (entry.name.toLowerCase().startsWith(q)) score += 40;
        else if (entry.id.toLowerCase().includes(q)) score += 20;
        return { entry, score };
      })
      .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name, 'zh-CN'))
      .slice(0, 30);

    const grouped = new Map<string, typeof scored>();
    for (const item of scored) {
      const list = grouped.get(item.entry.collectionLabel) ?? [];
      list.push(item);
      grouped.set(item.entry.collectionLabel, list);
    }

    return Array.from(grouped.entries()).map(([groupLabel, items]) => ({
      label: (
        <Text type="secondary" style={{ fontSize: 11, fontWeight: 600 }}>
          {groupLabel} ({items.length})
        </Text>
      ),
      options: items.map(({ entry }) => ({
        value: entry.id,
        label: (
          <div className="search-option-row">
            <span className="search-option-name">{entry.name}</span>
            <Text type="secondary" code style={{ fontSize: 11 }}>
              {entry.id}
            </Text>
          </div>
        ),
      })),
    }));
  }, [searchValue, index.searchEntries]);

  const renderMenuLabel = (label: string, count: number | null) => {
    const isEmpty = count === 0;
    return (
      <span className={`menu-item-label${isEmpty ? ' is-empty' : ''}`}>
        <span>{label}</span>
        {count !== null ? (
          <span className={`menu-count-pill num${isEmpty ? ' is-zero' : ''}`}>{count}</span>
        ) : null}
      </span>
    );
  };

  const menuItems: MenuProps['items'] = useMemo(() => {
    const step3cItems = PACK_FILES.filter((d) => d.step3c).map((d) => ({
      key: d.key,
      label: renderMenuLabel(d.label, getCollectionCount(pack, d.key as ViewKey)),
    }));

    const items: MenuProps['items'] = [
      {
        type: 'group',
        label: '核心资料',
        children: [
          { key: 'overview', icon: <AppstoreOutlined />, label: renderMenuLabel('总览', null) },
          {
            key: 'jobs',
            icon: <ApartmentOutlined />,
            label: renderMenuLabel('职业树', getCollectionCount(pack, 'jobs')),
          },
          {
            key: 'combatSkills',
            icon: <FireOutlined />,
            label: renderMenuLabel('战斗技能', getCollectionCount(pack, 'combatSkills')),
          },
          {
            key: 'statuses',
            icon: <ThunderboltOutlined />,
            label: renderMenuLabel('状态效果', getCollectionCount(pack, 'statuses')),
          },
          {
            key: 'certifications',
            icon: <SafetyCertificateOutlined />,
            label: renderMenuLabel('副职认证', getCollectionCount(pack, 'certifications')),
          },
        ],
      },
      {
        type: 'group',
        label: 'Step 3C 集合',
        children: step3cItems,
      },
      {
        type: 'group',
        label: '其他',
        children: [
          {
            key: 'locale',
            icon: <GlobalOutlined />,
            label: renderMenuLabel('语言包', getCollectionCount(pack, 'locale')),
          },
          ...(singleFile
            ? [
                {
                  key: 'singleFile',
                  icon: <FileTextOutlined />,
                  label: renderMenuLabel(singleFile.name, null),
                },
              ]
            : []),
        ],
      },
    ];
    return items;
  }, [pack, singleFile]);

  const breadcrumbItems = useMemo(() => {
    if (history.length <= 1) return [];
    const start = Math.max(0, historyIndex - 4);
    return history.slice(start, historyIndex + 1).map((entry, offset) => {
      const absIdx = start + offset;
      const isLast = absIdx === historyIndex;
      const title = entry.id
        ? `${getViewLabel(entry.view)} · ${getEntityText(index.locale, entry.id).name}`
        : getViewLabel(entry.view);
      return {
        key: `${absIdx}-${entry.view}-${entry.id ?? ''}`,
        title: isLast ? (
          <Text strong style={{ fontSize: 12 }}>{title}</Text>
        ) : (
          <a
            style={{ fontSize: 12 }}
            onClick={(e) => {
              e.preventDefault();
              setHistoryIndex(absIdx);
              navigateTo(entry.view, entry.id, { skipHistory: true });
            }}
          >
            {title}
          </a>
        ),
      };
    });
  }, [history, historyIndex, index.locale, navigateTo]);

  const statusTag = useMemo(() => {
    const version = pack.manifest ? `${pack.manifest.namespace} v${pack.manifest.version}` : '未加载';
    if (sourceMode === 'server') return <Tag color="green">{version} · 实时服务</Tag>;
    if (sourceMode === 'local') return <Tag color="blue">{version} · 本地目录</Tag>;
    if (sourceMode === 'file-only') return <Tag color="geekblue">单文件预览</Tag>;
    if (sourceMode === 'offline') return <Tag color="orange">离线模式</Tag>;
    return <Tag>加载中…</Tag>;
  }, [pack.manifest, sourceMode]);

  const renderContent = () => {
    if (loading && sourceMode === 'loading') {
      return (
        <div className="empty-center-wrap">
          <Spin tip="正在加载核心数据包…">
            <div style={{ padding: 36 }} />
          </Spin>
        </div>
      );
    }

    if (activeView === 'overview') {
      return (
        <OverviewView
          pack={pack}
          index={index}
          sourceMode={sourceMode}
          sourceLabel={sourceLabel}
          loadedAt={loadedAt}
          onNavigate={(v) => navigateTo(v)}
          onJumpEntity={jumpToEntity}
          onJumpSkillTag={(tag) => {
            setSkillFeatureTags([tag]);
            navigateTo('combatSkills');
          }}
          onPickDir={() => dirInputRef.current?.click()}
          onPickFile={() => fileInputRef.current?.click()}
        />
      );
    }

    if (activeView === 'jobs') {
      return (
        <JobsView
          pack={pack}
          index={index}
          selectedId={selectedIds.jobs ?? null}
          raceFilter={jobRaceFilter}
          detailMode={detailMode}
          onRaceFilterChange={setJobRaceFilter}
          onSelect={(id) => handleSelectInView('jobs', id)}
          onJumpEntity={jumpToEntity}
          onDetailModeChange={setDetailMode}
        />
      );
    }

    if (activeView === 'combatSkills') {
      return (
        <CombatSkillsView
          pack={pack}
          index={index}
          selectedId={selectedIds.combatSkills ?? null}
          activeFeatureTags={skillFeatureTags}
          detailMode={detailMode}
          onActiveFeatureTagsChange={setSkillFeatureTags}
          onSelect={(id) => handleSelectInView('combatSkills', id)}
          onJumpEntity={jumpToEntity}
          onDetailModeChange={setDetailMode}
        />
      );
    }

    if (activeView === 'statuses') {
      return (
        <StatusesView
          pack={pack}
          index={index}
          selectedId={selectedIds.statuses ?? null}
          detailMode={detailMode}
          onSelect={(id) => handleSelectInView('statuses', id)}
          onJumpEntity={jumpToEntity}
          onDetailModeChange={setDetailMode}
        />
      );
    }

    if (activeView === 'certifications') {
      return (
        <CertificationsView
          pack={pack}
          index={index}
          selectedId={selectedIds.certifications ?? null}
          detailMode={detailMode}
          onSelect={(id) => handleSelectInView('certifications', id)}
          onDetailModeChange={setDetailMode}
        />
      );
    }

    if (activeView === 'locale') {
      return (
        <LocaleView
          pack={pack}
          index={index}
          detailMode={detailMode}
          onJumpEntity={jumpToEntity}
          onDetailModeChange={setDetailMode}
        />
      );
    }

    if (activeView === 'singleFile') {
      return (
        <SingleFileView
          singleFile={singleFile}
          index={index}
          detailMode={detailMode}
          onJumpEntity={jumpToEntity}
          onDetailModeChange={setDetailMode}
        />
      );
    }

    if (isStep3cKey(activeView)) {
      return (
        <GenericCollectionView
          collectionKey={activeView}
          pack={pack}
          index={index}
          selectedId={selectedIds[activeView] ?? null}
          detailMode={detailMode}
          onSelect={(id) => handleSelectInView(activeView, id)}
          onJumpEntity={jumpToEntity}
          onDetailModeChange={setDetailMode}
          onReload={() => {
            void loadServerData(true);
          }}
          onPickFile={() => fileInputRef.current?.click()}
        />
      );
    }

    return null;
  };

  return (
    <Layout className="app-layout">
      <Header className="app-header">
        <div className="header-left">
          <Button
            type="text"
            className="brand-trigger"
            icon={<DatabaseOutlined style={{ color: '#1677ff', fontSize: 17 }} />}
            onClick={() => navigateTo('overview', null)}
          >
            <span className="brand-name">Lineage 数据查看器</span>
          </Button>
          {statusTag}
          <Space.Compact size="small">
            <Tooltip title="后退 (Alt+←)">
              <Button icon={<ArrowLeftOutlined />} disabled={historyIndex <= 0} onClick={goBack} />
            </Tooltip>
            <Tooltip title="前进 (Alt+→)">
              <Button
                icon={<ArrowRightOutlined />}
                disabled={historyIndex >= history.length - 1}
                onClick={goForward}
              />
            </Tooltip>
          </Space.Compact>
        </div>

        <div className="header-center">
          <AutoComplete
            style={{ width: '100%' }}
            value={searchValue}
            options={searchOptions}
            onSearch={setSearchValue}
            onSelect={(id) => {
              setSearchValue('');
              jumpToEntity(id);
            }}
            popupMatchSelectWidth={480}
            notFoundContent={
              searchValue.trim() ? (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  未找到匹配实体
                </Text>
              ) : null
            }
          >
            <Input
              ref={searchInputRef}
              size="middle"
              allowClear
              prefix={<SearchOutlined style={{ color: '#8c8c8c' }} />}
              suffix={<kbd className="kbd-key">/</kbd>}
              placeholder="全局搜索中文名、ID、描述、标签…"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchValue('');
                  searchInputRef.current?.blur();
                }
              }}
            />
          </AutoComplete>
        </div>

        <div className="header-right">
          <Space size={8}>
            <Tooltip title="从本地服务重新读取磁盘最新 JSON">
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={loading}
                onClick={() => {
                  void loadServerData(true);
                }}
              >
                重新加载
              </Button>
            </Tooltip>
            <Tooltip title="选择本地 packages/game-data/packs/core 目录">
              <Button
                size="small"
                icon={<FolderOpenOutlined />}
                onClick={() => dirInputRef.current?.click()}
              >
                选目录
              </Button>
            </Tooltip>
            <Tooltip title="打开单个或多个 JSON 文件预览">
              <Button
                size="small"
                icon={<FileTextOutlined />}
                onClick={() => fileInputRef.current?.click()}
              >
                JSON
              </Button>
            </Tooltip>
          </Space>

          <input
            ref={dirInputRef}
            type="file"
            multiple
            hidden
            {...({ webkitdirectory: '' } as Record<string, string>)}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []).map((file) => ({
                file,
                relativePath:
                  (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
              }));
              e.target.value = '';
              if (files.length > 0) void handleUploadedEntries(files);
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []).map((file) => ({
                file,
                relativePath: file.name,
              }));
              e.target.value = '';
              if (files.length > 0) void handleUploadedEntries(files);
            }}
          />
        </div>
      </Header>

      <Layout className="app-body">
        <Sider
          width={208}
          breakpoint="lg"
          collapsedWidth={0}
          theme="light"
          className="app-sider"
        >
          <Menu
            mode="inline"
            selectedKeys={[activeView]}
            items={menuItems}
            onClick={({ key }) => navigateTo(key as ViewKey)}
            style={{ borderInlineEnd: 0, background: 'transparent' }}
          />
        </Sider>

        <Content className="app-content">
          {breadcrumbItems.length > 0 ? (
            <div className="breadcrumb-strip">
              <Breadcrumb items={breadcrumbItems} />
            </div>
          ) : null}
          <div className="app-workspace">{renderContent()}</div>
        </Content>
      </Layout>

      {isDragging ? (
        <div className="drop-mask">
          <div className="drop-mask-inner">
            <FolderOpenOutlined style={{ fontSize: 32, color: '#1677ff', marginBottom: 8 }} />
            <div style={{ fontSize: 16, fontWeight: 600 }}>释放以加载本地数据</div>
            <Text type="secondary" style={{ fontSize: 13 }}>
              支持拖入整个 packs/core 目录，或任意 .json 文件即时预览
            </Text>
          </div>
        </div>
      ) : null}
    </Layout>
  );
}
