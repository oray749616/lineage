import { CopyOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Descriptions, Segmented, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { ReactNode } from 'react';
import {
  formatCondition,
  formatModifierValue,
  getEntityText,
  ID_PATTERN,
  isPositiveModifier,
  OP_LABELS,
  STAT_LABELS,
} from '../data/formatters';
import type { DataIndex, ModifierEntry, UnlockCondition } from '../types';

const { Text, Title } = Typography;

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function EntityLink({
  id,
  index,
  onJump,
  suffix,
}: {
  id: string;
  index: DataIndex;
  onJump: (id: string) => void;
  suffix?: string;
}) {
  const { name } = getEntityText(index.locale, id);
  const exists = index.entityById.has(id) || index.raceMap.has(id);

  if (!exists) {
    return <Text code>{name}</Text>;
  }

  return (
    <Button
      type="link"
      size="small"
      className="entity-link-btn"
      onClick={() => onJump(id)}
      title={`跳转至 ${id}`}
    >
      <span>{name}</span>
      {suffix ? <span className="entity-link-suffix">{suffix}</span> : null}
    </Button>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { message } = AntdApp.useApp();

  const handleCopy = async (): Promise<void> => {
    const ok = await copyToClipboard(text);
    if (ok) {
      message.success(`已复制${label ?? ''}`);
    } else {
      message.error('复制失败，请手动复制');
    }
  };

  return (
    <Button
      size="small"
      type="text"
      icon={<CopyOutlined />}
      onClick={() => {
        void handleCopy();
      }}
    >
      {label ? `复制${label}` : '复制'}
    </Button>
  );
}

export function DetailHeader({
  title,
  id,
  tags,
  desc,
  detailMode,
  onDetailModeChange,
}: {
  title: string;
  id: string;
  tags?: ReactNode;
  desc?: string;
  detailMode: 'readable' | 'json';
  onDetailModeChange: (mode: 'readable' | 'json') => void;
}) {
  return (
    <div className="detail-header">
      <div className="detail-header-main">
        <Space size={8} wrap align="center">
          <Title level={4} style={{ margin: 0 }}>
            {title}
          </Title>
          {tags}
        </Space>
        <Space size={6} wrap align="center" style={{ marginTop: 6 }}>
          <Text code className="mono-id">
            {id}
          </Text>
          <CopyButton text={id} label=" ID" />
        </Space>
        {desc ? (
          <Text type="secondary" style={{ display: 'block', marginTop: 6 }}>
            {desc}
          </Text>
        ) : null}
      </div>
      <Segmented
        value={detailMode}
        onChange={(val) => onDetailModeChange(val as 'readable' | 'json')}
        options={[
          { label: '结构化视图', value: 'readable' },
          { label: '原始 JSON', value: 'json' },
        ]}
      />
    </div>
  );
}

export function JsonPanel({ data, title }: { data: unknown; title?: string }) {
  const raw = JSON.stringify(data, null, 2) ?? '';
  return (
    <div className="json-box">
      <div className="json-box-bar">
        <Text type="secondary" style={{ fontSize: 12 }}>
          {title ?? '原始 JSON'} · <span className="num">{raw.length.toLocaleString('en-US')}</span> 字符
        </Text>
        <CopyButton text={raw} label=" JSON" />
      </div>
      <pre className="json-pre">{raw}</pre>
    </div>
  );
}

export function ModifiersTable({
  modifiers,
  emptyText = '无属性修饰符',
}: {
  modifiers?: readonly ModifierEntry[];
  emptyText?: string;
}) {
  if (!modifiers || modifiers.length === 0) {
    return <Text type="secondary">{emptyText}</Text>;
  }

  const columns: ColumnsType<ModifierEntry & { key: string }> = [
    {
      title: '属性',
      dataIndex: 'stat',
      key: 'stat',
      render: (stat: string) => (
        <Space size={6}>
          <Text strong>{STAT_LABELS[stat] ?? stat}</Text>
          <Text type="secondary" code style={{ fontSize: 11 }}>
            {stat}
          </Text>
        </Space>
      ),
    },
    {
      title: '运算方式',
      dataIndex: 'op',
      key: 'op',
      width: 110,
      render: (op: ModifierEntry['op']) => <Tag>{OP_LABELS[op] ?? op}</Tag>,
    },
    {
      title: '数值',
      key: 'value',
      width: 120,
      align: 'right',
      render: (_, record) => {
        const positive = isPositiveModifier(record);
        return (
          <Text strong className={`num ${positive ? 'val-pos' : 'val-neg'}`}>
            {formatModifierValue(record)}
          </Text>
        );
      },
    },
    {
      title: '生效条件',
      key: 'condition',
      render: (_, record) =>
        record.condition ? (
          <Tag color="orange">{formatCondition(record.condition)}</Tag>
        ) : (
          <Text type="secondary">无条件</Text>
        ),
    },
  ];

  const rows = modifiers.map((mod, idx) => ({ ...mod, key: `${mod.stat}-${mod.op}-${idx}` }));

  return (
    <Table
      size="small"
      bordered
      pagination={false}
      columns={columns}
      dataSource={rows}
    />
  );
}

export function UnlockConditionTags({
  conditions,
  index,
  onJump,
}: {
  conditions: readonly UnlockCondition[];
  index: DataIndex;
  onJump: (id: string) => void;
}) {
  if (conditions.length === 0) {
    return <Text type="secondary">初始职业，无前置条件</Text>;
  }

  return (
    <Space size={[6, 6]} wrap>
      {conditions.map((cond, i) => {
        if (cond.type === 'CHARACTER_LEVEL') {
          return (
            <Tag key={i} color="blue" className="num">
              角色等级 ≥ {cond.minLevel}
            </Tag>
          );
        }
        if (cond.type === 'JOB_LEVEL') {
          return (
            <Space key={i} size={4}>
              <Tag color="geekblue">职业等级 ≥ {cond.minLevel}</Tag>
              <EntityLink id={cond.jobId} index={index} onJump={onJump} />
            </Space>
          );
        }
        if (cond.type === 'SKILL_LEVEL') {
          return (
            <Tag key={i} color="cyan">
              {getEntityText(index.locale, cond.skillId).name} ≥ Lv.{cond.minLevel}
            </Tag>
          );
        }
        if (cond.type === 'ITEM_OWNED') {
          return (
            <Space key={i} size={4}>
              <Tag color="gold">持有物品 ×{cond.qty}</Tag>
              <EntityLink id={cond.itemId} index={index} onJump={onJump} />
            </Space>
          );
        }
        return (
          <Space key={i} size={4}>
            <Tag color="green">完成任务</Tag>
            <EntityLink id={cond.questId} index={index} onJump={onJump} />
          </Space>
        );
      })}
    </Space>
  );
}

export function GenericValue({
  value,
  index,
  onJump,
}: {
  value: unknown;
  index: DataIndex;
  onJump: (id: string) => void;
}) {
  if (value === null) return <Text type="secondary">null</Text>;
  if (value === undefined) return <Text type="secondary">-</Text>;
  if (typeof value === 'boolean') {
    return <Tag color={value ? 'green' : 'default'}>{value ? '是 (true)' : '否 (false)'}</Tag>;
  }
  if (typeof value === 'number') {
    return <Text strong className="num">{value.toLocaleString('en-US')}</Text>;
  }
  if (typeof value === 'string') {
    if (ID_PATTERN.test(value) && (index.entityById.has(value) || index.raceMap.has(value))) {
      return <EntityLink id={value} index={index} onJump={onJump} />;
    }
    return <Text>{value}</Text>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <Text type="secondary">[]</Text>;
    const isModifiers = value.every(
      (v): v is ModifierEntry =>
        typeof v === 'object' && v !== null && 'stat' in v && 'op' in v && 'value' in v,
    );
    if (isModifiers) {
      return <ModifiersTable modifiers={value} />;
    }
    if (value.every((v) => typeof v !== 'object' || v === null)) {
      return (
        <Space size={[6, 6]} wrap>
          {value.map((item, i) => (
            <span key={i}>
              <GenericValue value={item} index={index} onJump={onJump} />
            </span>
          ))}
        </Space>
      );
    }
    const records = value.filter(
      (v): v is Record<string, unknown> => typeof v === 'object' && v !== null,
    );
    const keys = Array.from(new Set(records.flatMap((obj) => Object.keys(obj))));
    const cols: ColumnsType<Record<string, unknown> & { _rowKey: number }> = keys.map((k) => ({
      title: k,
      dataIndex: k,
      key: k,
      render: (cell: unknown) => <GenericValue value={cell} index={index} onJump={onJump} />,
    }));
    const dataSource = records.map((obj, idx) => ({ ...obj, _rowKey: idx }));
    return (
      <Table
        size="small"
        bordered
        pagination={false}
        scroll={{ x: 'max-content' }}
        rowKey="_rowKey"
        columns={cols}
        dataSource={dataSource}
      />
    );
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <Text type="secondary">{'{}'}</Text>;
    return (
      <Descriptions size="small" bordered column={{ xs: 1, sm: 2, lg: 3 }}>
        {entries.map(([k, v]) => (
          <Descriptions.Item key={k} label={<span className="mono-id">{k}</span>}>
            <GenericValue value={v} index={index} onJump={onJump} />
          </Descriptions.Item>
        ))}
      </Descriptions>
    );
  }
  return <Text>{String(value)}</Text>;
}
