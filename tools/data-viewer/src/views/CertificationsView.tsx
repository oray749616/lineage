import { SearchOutlined } from '@ant-design/icons';
import { Divider, Empty, Input, Segmented, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { CopyButton, JsonPanel } from '../components/Common';
import { formatModifierText, getEntityText } from '../data/formatters';
import type { CertificationData, DataIndex, PackData } from '../types';

const { Text, Title } = Typography;

interface CertificationsViewProps {
  pack: PackData;
  index: DataIndex;
  selectedId: string | null;
  detailMode: 'readable' | 'json';
  onSelect: (id: string) => void;
  onDetailModeChange: (mode: 'readable' | 'json') => void;
}

export function CertificationsView({
  pack,
  index,
  selectedId,
  detailMode,
  onSelect,
  onDetailModeChange,
}: CertificationsViewProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pack.certifications.filter((cert) => {
      if (!q) return true;
      const text = getEntityText(index.locale, cert.id);
      return (
        text.name.toLowerCase().includes(q) ||
        cert.id.toLowerCase().includes(q) ||
        text.desc.toLowerCase().includes(q)
      );
    });
  }, [pack.certifications, index.locale, query]);

  const noviceList = useMemo(
    () => filtered.filter((c) => c.allowedSubclassLevels.some((lv) => lv === 65 || lv === 70)),
    [filtered],
  );
  const masterList = useMemo(
    () => filtered.filter((c) => c.allowedSubclassLevels.includes(75)),
    [filtered],
  );

  const columns: ColumnsType<CertificationData> = [
    {
      title: '认证名称',
      key: 'name',
      width: 210,
      render: (_, cert) => {
        const text = getEntityText(index.locale, cert.id);
        return (
          <div>
            <Text strong>{text.name}</Text>
            {text.desc ? (
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>{text.desc}</Text>
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      title: '实体 ID',
      dataIndex: 'id',
      width: 250,
      render: (id: string) => (
        <Space size={4}>
          <Text code className="mono-id" style={{ fontSize: 12 }}>{id}</Text>
          <CopyButton text={id} />
        </Space>
      ),
    },
    {
      title: '副职门槛',
      dataIndex: 'allowedSubclassLevels',
      width: 110,
      render: (levels: number[]) => (
        <Space size={4}>
          {levels.map((lv) => (
            <Tag key={lv} color={lv === 75 ? 'gold' : 'blue'} className="num">
              Lv.{lv}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: '最大等级',
      dataIndex: 'maxLevel',
      width: 90,
      align: 'right',
      render: (lv: number) => <Text strong className="num">Lv.{lv}</Text>,
    },
    {
      title: '每级加成',
      key: 'perLevel',
      render: (_, cert) => (
        <Space direction="vertical" size={2}>
          {cert.modifiersPerLevel.map((m, i) => (
            <Text key={i} className="num">
              {formatModifierText(m)}
            </Text>
          ))}
        </Space>
      ),
    },
    {
      title: '满级累计加成',
      key: 'maxTotal',
      render: (_, cert) => (
        <Space direction="vertical" size={2}>
          {cert.modifiersPerLevel.map((m, i) => {
            const total = { ...m, value: Number((m.value * cert.maxLevel).toFixed(6)) };
            return (
              <Text key={i} strong className="num val-pos">
                {formatModifierText(total)}
              </Text>
            );
          })}
        </Space>
      ),
    },
  ];

  const renderExpanded = (cert: CertificationData) => {
    const levels = Array.from({ length: cert.maxLevel }, (_, idx) => {
      const lv = idx + 1;
      const summary = cert.modifiersPerLevel
        .map((m) => formatModifierText({ ...m, value: Number((m.value * lv).toFixed(6)) }))
        .join('；');
      return { key: lv, lv, summary };
    });
    return (
      <div style={{ padding: '4px 0' }}>
        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
          1..{cert.maxLevel} 级累计成长阶梯（对主副全职业永久生效）：
        </Text>
        <Table
          size="small"
          bordered
          pagination={false}
          dataSource={levels}
          columns={[
            {
              title: '等级',
              dataIndex: 'lv',
              width: 100,
              align: 'right',
              render: (lv: number) => (
                <Space size={4}>
                  <Text strong className="num">Lv.{lv}</Text>
                  {lv === cert.maxLevel ? <Tag color="gold">满级</Tag> : null}
                </Space>
              ),
            },
            {
              title: '累计属性加成',
              dataIndex: 'summary',
              render: (s: string) => <Text className="num val-pos">{s}</Text>,
            },
          ]}
        />
      </div>
    );
  };

  return (
    <div className="page-scroll">
      <div className="detail-header">
        <div className="detail-header-main">
          <Title level={4} style={{ margin: 0 }}>
            副职认证（{pack.certifications.length}）
          </Title>
          <Text type="secondary" style={{ fontSize: 13 }}>
            按 65/70 级共用认证与 75 级大师认证分组，点击行前展开符可查看 1..maxLevel 逐级累计表。
          </Text>
        </div>
        <Space size={10}>
          <Input
            allowClear
            size="small"
            style={{ width: 220 }}
            prefix={<SearchOutlined />}
            placeholder="搜索认证名 / ID…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Segmented
            value={detailMode}
            onChange={(val) => onDetailModeChange(val as 'readable' | 'json')}
            options={[
              { label: '结构化表格', value: 'readable' },
              { label: '原始 JSON', value: 'json' },
            ]}
          />
        </Space>
      </div>

      {detailMode === 'json' ? (
        <JsonPanel data={filtered} title="jobs/certifications.json" />
      ) : filtered.length === 0 ? (
        <Empty description="无匹配副职认证" />
      ) : (
        <>
          <Divider orientation="left" orientationMargin={0}>
            65 / 70 级共用认证（{noviceList.length}）
          </Divider>
          <Table
            size="small"
            bordered
            pagination={false}
            rowKey="id"
            columns={columns}
            dataSource={noviceList}
            expandable={{
              expandedRowRender: renderExpanded,
              defaultExpandedRowKeys: selectedId ? [selectedId] : [],
            }}
            onRow={(record) => ({
              onClick: () => onSelect(record.id),
            })}
            rowClassName={(record) => (record.id === selectedId ? 'table-row-selected' : '')}
          />

          <Divider orientation="left" orientationMargin={0} style={{ marginTop: 24 }}>
            75 级大师认证（{masterList.length}）
          </Divider>
          <Table
            size="small"
            bordered
            pagination={false}
            rowKey="id"
            columns={columns}
            dataSource={masterList}
            expandable={{
              expandedRowRender: renderExpanded,
              defaultExpandedRowKeys: selectedId ? [selectedId] : [],
            }}
            onRow={(record) => ({
              onClick: () => onSelect(record.id),
            })}
            rowClassName={(record) => (record.id === selectedId ? 'table-row-selected' : '')}
          />
        </>
      )}
    </div>
  );
}
