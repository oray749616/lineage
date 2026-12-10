import { FileTextOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import {
  Button,
  Descriptions,
  Empty,
  Input,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { DetailHeader, EntityLink, GenericValue, JsonPanel } from '../components/Common';
import { getEntityText, PACK_FILES } from '../data/formatters';
import type {
  DataIndex,
  GenericEntity,
  PackData,
  SingleFileState,
  Step3cCollectionKey,
} from '../types';

const { Text, Title } = Typography;

export function GenericCollectionView({
  collectionKey,
  pack,
  index,
  selectedId,
  detailMode,
  onSelect,
  onJumpEntity,
  onDetailModeChange,
  onReload,
  onPickFile,
}: {
  collectionKey: Step3cCollectionKey;
  pack: PackData;
  index: DataIndex;
  selectedId: string | null;
  detailMode: 'readable' | 'json';
  onSelect: (id: string) => void;
  onJumpEntity: (id: string) => void;
  onDetailModeChange: (mode: 'readable' | 'json') => void;
  onReload: () => void;
  onPickFile: () => void;
}) {
  const [query, setQuery] = useState('');
  const def = PACK_FILES.find((d) => d.key === collectionKey);
  const items = pack[collectionKey];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const name = getEntityText(index.locale, item.id).name.toLowerCase();
      return (
        name.includes(q) ||
        item.id.toLowerCase().includes(q) ||
        JSON.stringify(item).toLowerCase().includes(q)
      );
    });
  }, [items, index.locale, query]);

  if (items.length === 0) {
    return (
      <div className="page-scroll empty-center-wrap">
        <Empty
          description={
            <Space direction="vertical" size={4}>
              <Text strong>{def?.label ?? collectionKey}（当前 0 条）</Text>
              <Text type="secondary">
                文件 <Text code>packages/game-data/packs/core/{def?.path}</Text> 当前为空数组{' '}
                <Text code>[]</Text>（Step 3C 待填充）。
              </Text>
              <Text type="secondary">
                填充数据后点击「重新加载」即可自动以通用表格与结构化视图展示，零代码改动。
              </Text>
            </Space>
          }
        >
          <Space>
            <Button icon={<ReloadOutlined />} onClick={onReload}>
              重新检查磁盘
            </Button>
            <Button icon={<FileTextOutlined />} onClick={onPickFile}>
              打开 / 预览本地 JSON
            </Button>
          </Space>
        </Empty>
      </div>
    );
  }

  const selected: GenericEntity =
    items.find((it) => it.id === selectedId) ?? filtered[0] ?? items[0]!;

  return (
    <div className="split-pane">
      <div className="split-left">
        <div className="pane-toolbar">
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined />}
            placeholder={`搜索 ${def?.label ?? ''} 名称 / ID / 字段…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="filter-count-bar">
            <Text type="secondary" style={{ fontSize: 12 }}>
              匹配 <Text strong className="num">{filtered.length}</Text> / {items.length}
            </Text>
          </div>
        </div>

        <div className="pane-list-scroll">
          <div className="flat-list">
            {filtered.map((item) => {
              const isSelected = selected.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`flat-list-item${isSelected ? ' is-selected' : ''}`}
                  onClick={() => onSelect(item.id)}
                >
                  <div className="flat-list-item-top">
                    <span className="flat-list-item-name">
                      {getEntityText(index.locale, item.id).name}
                    </span>
                    {typeof item.grade === 'string' ? <Tag color="gold">{item.grade}</Tag> : null}
                  </div>
                  <div className="flat-list-item-id">{item.id}</div>
                  <div className="flat-list-item-tags">
                    {typeof item.category === 'string' ? (
                      <Tag color="blue" style={{ margin: 0, fontSize: 11 }}>{item.category}</Tag>
                    ) : null}
                    {typeof item.combatLevel === 'number' ? (
                      <Tag color="orange" style={{ margin: 0, fontSize: 11 }}>Lv.{item.combatLevel}</Tag>
                    ) : null}
                    {typeof item.recommendedLevel === 'number' ? (
                      <Tag color="green" style={{ margin: 0, fontSize: 11 }}>推荐 Lv.{item.recommendedLevel}</Tag>
                    ) : null}
                    {item.isBoss === true ? (
                      <Tag color="red" style={{ margin: 0, fontSize: 11 }}>BOSS</Tag>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="split-right">
        <DetailHeader
          title={getEntityText(index.locale, selected.id).name}
          id={selected.id}
          desc={getEntityText(index.locale, selected.id).desc}
          detailMode={detailMode}
          onDetailModeChange={onDetailModeChange}
          tags={<Tag color="blue">{def?.label ?? collectionKey}</Tag>}
        />
        {detailMode === 'json' ? (
          <JsonPanel data={selected} title={`${def?.label ?? collectionKey} · ${selected.id}`} />
        ) : (
          <Descriptions bordered size="small" column={1}>
            {Object.entries(selected)
              .filter(([k]) => k !== 'id')
              .map(([k, v]) => (
                <Descriptions.Item key={k} label={<span className="mono-id">{k}</span>}>
                  <GenericValue value={v} index={index} onJump={onJumpEntity} />
                </Descriptions.Item>
              ))}
          </Descriptions>
        )}
      </div>
    </div>
  );
}

interface LocaleRow {
  id: string;
  prefix: string;
  name: string;
  desc: string;
}

export function LocaleView({
  pack,
  index,
  detailMode,
  onJumpEntity,
  onDetailModeChange,
}: {
  pack: PackData;
  index: DataIndex;
  detailMode: 'readable' | 'json';
  onJumpEntity: (id: string) => void;
  onDetailModeChange: (mode: 'readable' | 'json') => void;
}) {
  const [query, setQuery] = useState('');
  const [prefix, setPrefix] = useState('all');

  const allRows: LocaleRow[] = useMemo(() => {
    const out: LocaleRow[] = [];
    for (const [id, entry] of Object.entries(pack.locale.entities)) {
      out.push({ id, prefix: id.split(':')[1] ?? 'other', name: entry.name, desc: entry.desc });
    }
    for (const [id, entry] of Object.entries(pack.locale.skills)) {
      out.push({ id, prefix: id.split(':')[1] ?? 'skill', name: entry.name, desc: entry.desc });
    }
    return out;
  }, [pack.locale]);

  const prefixes = useMemo(
    () => Array.from(new Set(allRows.map((r) => r.prefix))).sort(),
    [allRows],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((row) => {
      if (prefix !== 'all' && row.prefix !== prefix) return false;
      if (!q) return true;
      return (
        row.id.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.desc.toLowerCase().includes(q)
      );
    });
  }, [allRows, prefix, query]);

  const columns: ColumnsType<LocaleRow> = [
    {
      title: '实体跳转',
      dataIndex: 'id',
      width: 170,
      render: (id: string) => <EntityLink id={id} index={index} onJump={onJumpEntity} />,
    },
    {
      title: 'ID',
      dataIndex: 'id',
      width: 250,
      render: (id: string) => <Text code className="mono-id" style={{ fontSize: 12 }}>{id}</Text>,
    },
    {
      title: '中文名称',
      dataIndex: 'name',
      width: 160,
      render: (name: string) => <Text strong>{name}</Text>,
    },
    {
      title: '描述文案',
      dataIndex: 'desc',
      render: (desc: string) => <Text type="secondary">{desc}</Text>,
    },
  ];

  return (
    <div className="page-scroll">
      <div className="detail-header">
        <div className="detail-header-main">
          <Title level={4} style={{ margin: 0 }}>
            中文语言包（{allRows.length}）
          </Title>
          <Text type="secondary" style={{ fontSize: 13 }}>
            文件 <Text code>locales/zh-CN.json</Text> · entities: {Object.keys(pack.locale.entities).length}，skills:{' '}
            {Object.keys(pack.locale.skills).length}
          </Text>
        </div>
        <Segmented
          value={detailMode}
          onChange={(val) => onDetailModeChange(val as 'readable' | 'json')}
          options={[
            { label: '词条表格', value: 'readable' },
            { label: '原始 JSON', value: 'json' },
          ]}
        />
      </div>

      {detailMode === 'json' ? (
        <JsonPanel data={pack.locale} title="locales/zh-CN.json" />
      ) : (
        <>
          <Space size={10} wrap style={{ marginBottom: 12 }}>
            <Input
              allowClear
              size="small"
              style={{ width: 260 }}
              prefix={<SearchOutlined />}
              placeholder="搜索词条名 / ID / 描述…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Segmented
              size="small"
              value={prefix}
              onChange={(val) => setPrefix(String(val))}
              options={[
                { label: `全部 (${allRows.length})`, value: 'all' },
                ...prefixes.map((p) => ({ label: p, value: p })),
              ]}
            />
          </Space>
          <Table
            size="small"
            bordered
            rowKey="id"
            pagination={{ pageSize: 30, showSizeChanger: true }}
            columns={columns}
            dataSource={filtered}
          />
        </>
      )}
    </div>
  );
}

export function SingleFileView({
  singleFile,
  index,
  detailMode,
  onJumpEntity,
  onDetailModeChange,
}: {
  singleFile: SingleFileState | null;
  index: DataIndex;
  detailMode: 'readable' | 'json';
  onJumpEntity: (id: string) => void;
  onDetailModeChange: (mode: 'readable' | 'json') => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  if (!singleFile) {
    return (
      <div className="page-scroll empty-center-wrap">
        <Empty description="尚未打开单文件 JSON" />
      </div>
    );
  }

  if (Array.isArray(singleFile.data)) {
    const q = query.trim().toLowerCase();
    const rows = singleFile.data
      .map((item, i) => ({ item, i }))
      .filter(({ item, i }) => !q || String(i).includes(q) || JSON.stringify(item).toLowerCase().includes(q));
    const current = rows.find((r) => r.i === selectedIdx) ?? rows[0] ?? null;

    return (
      <div className="split-pane">
        <div className="split-left">
          <div className="pane-toolbar">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索数组条目…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="filter-count-bar">
              <Text type="secondary" style={{ fontSize: 12 }}>
                匹配 <Text strong className="num">{rows.length}</Text> / {singleFile.data.length} 条
              </Text>
            </div>
          </div>
          <div className="pane-list-scroll">
            <div className="flat-list">
              {rows.map(({ item, i }) => {
                const rec = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : null;
                const rawTitle = rec?.name ?? rec?.id ?? `Item #${i}`;
                const titleStr = typeof rawTitle === 'string' ? getEntityText(index.locale, rawTitle).name : String(rawTitle);
                const subStr = typeof rec?.id === 'string' ? rec.id : `索引 #${i}`;
                return (
                  <button
                    key={i}
                    type="button"
                    className={`flat-list-item${current?.i === i ? ' is-selected' : ''}`}
                    onClick={() => setSelectedIdx(i)}
                  >
                    <div className="flat-list-item-top">
                      <span className="flat-list-item-name">{titleStr}</span>
                      <Tag style={{ margin: 0 }}>#{i}</Tag>
                    </div>
                    <div className="flat-list-item-id">{subStr}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <div className="split-right">
          <DetailHeader
            title={`${singleFile.name} [${current ? `#${current.i}` : '空'}]`}
            id={`${singleFile.data.length} 条 · ${(singleFile.size / 1024).toFixed(1)} KB`}
            detailMode={detailMode}
            onDetailModeChange={onDetailModeChange}
            tags={<Tag color="blue">单文件 JSON 预览</Tag>}
          />
          {detailMode === 'json' || !current ? (
            <JsonPanel data={current ? current.item : singleFile.data} title={singleFile.name} />
          ) : (
            <GenericValue value={current.item} index={index} onJump={onJumpEntity} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="page-scroll">
      <DetailHeader
        title={singleFile.name}
        id={`${(singleFile.size / 1024).toFixed(1)} KB`}
        detailMode={detailMode}
        onDetailModeChange={onDetailModeChange}
        tags={<Tag color="blue">单文件 JSON 预览</Tag>}
      />
      {detailMode === 'json' ? (
        <JsonPanel data={singleFile.data} title={singleFile.name} />
      ) : (
        <GenericValue value={singleFile.data} index={index} onJump={onJumpEntity} />
      )}
    </div>
  );
}
