import { FolderOpenOutlined, FileTextOutlined } from '@ant-design/icons';
import { Alert, Button, Col, Divider, Row, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { EntityLink } from '../components/Common';
import {
  CONTROL_LABELS,
  getCollectionCount,
  PACK_FILES,
  SKILL_FEATURE_TAGS,
  SKILL_KIND_META,
  STATUS_CATEGORY_META,
} from '../data/formatters';
import type {
  CombatSkillKind,
  DataIndex,
  PackData,
  SkillFeatureTagKey,
  SourceMode,
  StatusCategory,
  StatusControl,
  ViewKey,
} from '../types';

const { Text, Title } = Typography;

interface OverviewViewProps {
  pack: PackData;
  index: DataIndex;
  sourceMode: SourceMode;
  sourceLabel: string;
  loadedAt: Date | null;
  onNavigate: (view: ViewKey) => void;
  onJumpEntity: (id: string) => void;
  onJumpSkillTag: (tag: SkillFeatureTagKey) => void;
  onPickDir: () => void;
  onPickFile: () => void;
}

interface RaceMatrixRow {
  key: string;
  raceId: string | null;
  label: string;
  t0: number;
  t1: number;
  t2: number;
  t3: number;
  total: number;
  isTotal?: boolean;
}

interface PackFileRow {
  key: string;
  label: string;
  path: string;
  count: number;
  targetView: ViewKey;
  stage: string;
}

export function OverviewView({
  pack,
  index,
  sourceMode,
  sourceLabel,
  loadedAt,
  onNavigate,
  onJumpEntity,
  onJumpSkillTag,
  onPickDir,
  onPickFile,
}: OverviewViewProps) {
  const localeTotal =
    Object.keys(pack.locale.entities).length + Object.keys(pack.locale.skills).length;

  // 4-Race x Tier 0/1/2/3 Matrix
  const tierTotals: [number, number, number, number] = [0, 0, 0, 0];
  const raceMatrixRows: RaceMatrixRow[] = pack.races.map((race) => {
    const rJobs = index.jobsByRace.get(race.id) ?? [];
    const counts: [number, number, number, number] = [0, 0, 0, 0];
    for (const j of rJobs) {
      if (j.tier >= 0 && j.tier <= 3) {
        counts[j.tier] = (counts[j.tier] ?? 0) + 1;
        tierTotals[j.tier] = (tierTotals[j.tier] ?? 0) + 1;
      }
    }
    return {
      key: race.id,
      raceId: race.id,
      label: race.id,
      t0: counts[0],
      t1: counts[1],
      t2: counts[2],
      t3: counts[3],
      total: rJobs.length,
    };
  });
  raceMatrixRows.push({
    key: '__total__',
    raceId: null,
    label: '总计',
    t0: tierTotals[0],
    t1: tierTotals[1],
    t2: tierTotals[2],
    t3: tierTotals[3],
    total: pack.jobs.length,
    isTotal: true,
  });

  const raceColumns: ColumnsType<RaceMatrixRow> = [
    {
      title: '种族',
      key: 'race',
      render: (_, row) =>
        row.raceId ? (
          <EntityLink id={row.raceId} index={index} onJump={onJumpEntity} />
        ) : (
          <Text strong>{row.label}</Text>
        ),
    },
    {
      title: '0 转（初始）',
      dataIndex: 't0',
      align: 'right',
      render: (v: number, row) => <Text strong={row.isTotal} className="num">{v}</Text>,
    },
    {
      title: '1 转',
      dataIndex: 't1',
      align: 'right',
      render: (v: number, row) => <Text strong={row.isTotal} className="num">{v}</Text>,
    },
    {
      title: '2 转',
      dataIndex: 't2',
      align: 'right',
      render: (v: number, row) => <Text strong={row.isTotal} className="num">{v}</Text>,
    },
    {
      title: '3 转',
      dataIndex: 't3',
      align: 'right',
      render: (v: number, row) => <Text strong={row.isTotal} className="num">{v}</Text>,
    },
    {
      title: '小计',
      dataIndex: 'total',
      align: 'right',
      render: (v: number) => (
        <Text strong className="num" style={{ color: '#1677ff' }}>
          {v}
        </Text>
      ),
    },
  ];

  // Combat skill kind table
  const kindOrder: CombatSkillKind[] = ['passive', 'active', 'buff', 'toggle', 'song', 'dance'];
  const skillKindRows = kindOrder.map((kind) => {
    const count = pack.combatSkills.filter((s) => s.kind === kind).length;
    return {
      key: kind,
      kind,
      label: SKILL_KIND_META[kind].label,
      color: SKILL_KIND_META[kind].color,
      count,
      share: pack.combatSkills.length > 0 ? `${((count / pack.combatSkills.length) * 100).toFixed(1)}%` : '0%',
    };
  });

  // Status category table
  const catOrder: StatusCategory[] = ['buff', 'debuff', 'toggle', 'song', 'dance'];
  const statusCatRows = catOrder.map((cat) => {
    const count = pack.statuses.filter((s) => s.category === cat).length;
    return {
      key: cat,
      category: cat,
      label: STATUS_CATEGORY_META[cat].short,
      color: STATUS_CATEGORY_META[cat].color,
      count,
      share: pack.statuses.length > 0 ? `${((count / pack.statuses.length) * 100).toFixed(1)}%` : '0%',
    };
  });

  const controlOrder: StatusControl[] = ['stun', 'sleep', 'silence', 'root'];
  const cleanseableCount = pack.statuses.filter((s) => s.cleanseable !== false).length;

  // 16 Core files inventory table
  const fileRows: PackFileRow[] = PACK_FILES.map((def) => {
    let count = 0;
    let targetView: ViewKey = 'overview';
    if (def.key === 'manifest') {
      count = pack.manifest ? 1 : 0;
      targetView = 'overview';
    } else if (def.key === 'locale') {
      count = localeTotal;
      targetView = 'locale';
    } else if (def.key === 'races') {
      count = pack.races.length;
      targetView = 'jobs';
    } else {
      targetView = def.key;
      count = getCollectionCount(pack, targetView);
    }
    const stage = def.isMeta ? '元数据' : def.step3c ? 'Step 3C' : 'Step 3A/3B';
    return {
      key: def.key,
      label: def.label,
      path: def.path,
      count,
      targetView,
      stage,
    };
  });

  const fileColumns: ColumnsType<PackFileRow> = [
    {
      title: '集合名称',
      dataIndex: 'label',
      render: (label: string, row) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => onNavigate(row.targetView)}>
          {label}
        </Button>
      ),
    },
    {
      title: '相对路径',
      dataIndex: 'path',
      render: (p: string) => <Text code style={{ fontSize: 12 }}>{p}</Text>,
    },
    {
      title: '里程碑阶段',
      dataIndex: 'stage',
      width: 110,
      render: (s: string) => <Tag color={s === 'Step 3C' ? 'default' : 'blue'}>{s}</Tag>,
    },
    {
      title: '条数',
      dataIndex: 'count',
      width: 90,
      align: 'right',
      render: (c: number) => (
        <Text strong={c > 0} type={c === 0 ? 'secondary' : undefined} className="num">
          {c}
        </Text>
      ),
    },
  ];

  return (
    <div className="page-scroll">
      {sourceMode === 'offline' ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="当前未连接到本地服务"
          description={
            <Space direction="vertical" size={8}>
              <span>
                可点击下方按钮选择 <code>packages/game-data/packs/core</code> 目录，或直接将目录 / 任意 <code>.json</code> 文件拖入窗口。
              </span>
              <Space>
                <Button size="small" type="primary" icon={<FolderOpenOutlined />} onClick={onPickDir}>
                  选择 packs/core 目录
                </Button>
                <Button size="small" icon={<FileTextOutlined />} onClick={onPickFile}>
                  打开 JSON 文件
                </Button>
              </Space>
            </Space>
          }
        />
      ) : null}

      <div className="section-header-block">
        <Title level={4} style={{ margin: 0 }}>
          核心数据包总览
        </Title>
        <Text type="secondary" style={{ fontSize: 13 }}>
          命名空间 <Text code>{pack.manifest?.namespace ?? '-'}</Text> · 版本{' '}
          <Text code>{pack.manifest?.version ?? '-'}</Text> · 数据源：{sourceLabel}
          {loadedAt ? ` · 最近刷新：${loadedAt.toLocaleTimeString('zh-CN', { hour12: false })}` : ''}
        </Text>
      </div>

      <Row gutter={[16, 16]} className="kpi-row">
        <Col xs={12} sm={8} md={4}>
          <Statistic title="种族" value={pack.races.length} valueStyle={{ fontVariantNumeric: 'tabular-nums' }} />
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Statistic title="职业" value={pack.jobs.length} valueStyle={{ fontVariantNumeric: 'tabular-nums' }} />
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Statistic title="战斗技能" value={pack.combatSkills.length} valueStyle={{ fontVariantNumeric: 'tabular-nums' }} />
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Statistic title="状态效果" value={pack.statuses.length} valueStyle={{ fontVariantNumeric: 'tabular-nums' }} />
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Statistic title="副职认证" value={pack.certifications.length} valueStyle={{ fontVariantNumeric: 'tabular-nums' }} />
        </Col>
        <Col xs={12} sm={8} md={4}>
          <Statistic title="中文词条" value={localeTotal} valueStyle={{ fontVariantNumeric: 'tabular-nums' }} />
        </Col>
      </Row>

      <Divider />

      <div className="section-block">
        <div className="section-title-row">
          <Title level={5} style={{ margin: 0 }}>
            4 种族 × 0 / 1 / 2 / 3 转职业分布
          </Title>
          <Button type="link" size="small" onClick={() => onNavigate('jobs')}>
            进入职业树 →
          </Button>
        </div>
        <Table
          size="small"
          bordered
          pagination={false}
          columns={raceColumns}
          dataSource={raceMatrixRows}
          rowClassName={(row) => (row.isTotal ? 'table-summary-row' : '')}
        />
      </div>

      <Divider />

      <Row gutter={[24, 24]}>
        <Col xs={24} lg={12}>
          <div className="section-title-row">
            <Title level={5} style={{ margin: 0 }}>
              战斗技能类型分布（{pack.combatSkills.length}）
            </Title>
            <Button type="link" size="small" onClick={() => onNavigate('combatSkills')}>
              浏览技能 →
            </Button>
          </div>
          <Table
            size="small"
            bordered
            pagination={false}
            dataSource={skillKindRows}
            columns={[
              {
                title: '类型',
                key: 'kind',
                render: (_, r) => (
                  <Space size={6}>
                    <Tag color={r.color}>{r.label}</Tag>
                    <Text type="secondary" code style={{ fontSize: 11 }}>{r.kind}</Text>
                  </Space>
                ),
              },
              {
                title: '数量',
                dataIndex: 'count',
                align: 'right',
                render: (v: number) => <Text strong={v > 0} className="num">{v}</Text>,
              },
              {
                title: '占比',
                dataIndex: 'share',
                align: 'right',
                render: (s: string) => <Text type="secondary" className="num">{s}</Text>,
              },
            ]}
          />
          <div style={{ marginTop: 12 }}>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
              特性标签快捷跳转：
            </Text>
            <Space size={[6, 6]} wrap>
              {SKILL_FEATURE_TAGS.map((tag) => {
                let count = 0;
                for (const set of index.skillFeatures.values()) {
                  if (set.has(tag.key)) count += 1;
                }
                return (
                  <Button
                    key={tag.key}
                    size="small"
                    onClick={() => onJumpSkillTag(tag.key)}
                  >
                    {tag.label} (<span className="num">{count}</span>)
                  </Button>
                );
              })}
            </Space>
          </div>
        </Col>

        <Col xs={24} lg={12}>
          <div className="section-title-row">
            <Title level={5} style={{ margin: 0 }}>
              状态效果分类统计（{pack.statuses.length}）
            </Title>
            <Button type="link" size="small" onClick={() => onNavigate('statuses')}>
              浏览状态 →
            </Button>
          </div>
          <Table
            size="small"
            bordered
            pagination={false}
            dataSource={statusCatRows}
            columns={[
              {
                title: '分类',
                key: 'category',
                render: (_, r) => (
                  <Space size={6}>
                    <Tag color={r.color}>{r.label}</Tag>
                    <Text type="secondary" code style={{ fontSize: 11 }}>{r.category}</Text>
                  </Space>
                ),
              },
              {
                title: '数量',
                dataIndex: 'count',
                align: 'right',
                render: (v: number) => <Text strong={v > 0} className="num">{v}</Text>,
              },
              {
                title: '占比',
                dataIndex: 'share',
                align: 'right',
                render: (s: string) => <Text type="secondary" className="num">{s}</Text>,
              },
            ]}
          />
          <div style={{ marginTop: 12 }}>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
              控制类型与净化统计（可净化 <span className="num">{cleanseableCount}</span> / 不可净化{' '}
              <span className="num">{pack.statuses.length - cleanseableCount}</span>）：
            </Text>
            <Space size={[6, 6]} wrap>
              {controlOrder.map((ctrl) => {
                const cnt = pack.statuses.filter((s) => s.control === ctrl).length;
                return (
                  <Tag key={ctrl} color={cnt > 0 ? 'red' : 'default'}>
                    {CONTROL_LABELS[ctrl]} ({ctrl}): <span className="num">{cnt}</span>
                  </Tag>
                );
              })}
            </Space>
          </div>
        </Col>
      </Row>

      <Divider />

      <div className="section-block">
        <div className="section-title-row">
          <Title level={5} style={{ margin: 0 }}>
            全部 16 份核心数据文件清单
          </Title>
          <Text type="secondary" style={{ fontSize: 12 }}>
            Step 3C 空集合填充数据后点击顶部「重新加载」自动生效
          </Text>
        </div>
        <Table
          size="small"
          bordered
          pagination={false}
          columns={fileColumns}
          dataSource={fileRows}
        />
      </div>
    </div>
  );
}
