import {
  type ClDhcpNetworkDesired,
  type ClDhcpServerDesired,
  type ClIpAddressDesired,
  type ClRouterDesired,
  type ClSettings,
  dhcpServerPoolRanges,
} from '@shared/countrylock-bundle';
import { FormSection } from '@/components/page/form-section';
import { Select, type SelectOption } from '@/components/select';
import { Button } from '@/components/ui/button';
import { TextField } from './text-field';

const POOL_LABEL_OPTIONS: SelectOption[] = [
  { value: 'all', label: 'Semua' },
  { value: 'mikrotik-only', label: 'Khusus Mikrotik' },
];

/**
 * Pilihan bridge untuk SATU baris (IP Address/DHCP Server): bila nilai bridge baris itu tidak ada lagi di daftar
 * Bridge saat ini (dihapus atau diganti nama), tambahkan nilai lama itu sebagai opsi dengan label yang jelas
 * membedakannya, agar `Select` tetap menampilkan nama lama (bukan string kosong) dan admin sadar rujukannya yatim.
 * Baris lain yang bridge-nya masih ada tidak terpengaruh.
 */
function withOrphanBridge(options: SelectOption[], current: string): SelectOption[] {
  if (!current || options.some((option) => option.value === current)) return options;
  return [...options, { value: current, label: `${current} (tidak ada di daftar bridge)` }];
}

export interface RouterDesiredFieldsProps {
  value: ClRouterDesired;
  network: ClSettings['network'];
  onChange: (next: ClRouterDesired) => void;
}

/**
 * Bagian "Konfigurasi Router": bridge, IP Address, DHCP Server (dengan IP Pool pratinjau read-only atau alamat
 * terkunci menurut `poolLabel`), dan DHCP Network pada router jump. Daftar baris tambah/hapus memakai pola array-state
 * inline yang sama dengan penugasan lokasi/BU di `user-form.tsx` (tanpa id baris stabil, jadi React key memakai
 * indeks).
 */
export function RouterDesiredFields({ value, network, onChange }: RouterDesiredFieldsProps) {
  const bridgeOptions: SelectOption[] = value.bridges.map((bridge) => ({
    value: bridge.name,
    label: bridge.name,
  }));

  return (
    <div className="space-y-6">
      <BridgeListField
        value={value.bridges}
        onChange={(bridges) => onChange({ ...value, bridges })}
      />
      <IpAddressListField
        value={value.addresses}
        bridgeOptions={bridgeOptions}
        onChange={(addresses) => onChange({ ...value, addresses })}
      />
      <DhcpServerListField
        value={value.dhcpServers}
        bridgeOptions={bridgeOptions}
        routerDesired={value}
        network={network}
        onChange={(dhcpServers) => onChange({ ...value, dhcpServers })}
      />
      <DhcpNetworkListField
        value={value.dhcpNetworks}
        onChange={(dhcpNetworks) => onChange({ ...value, dhcpNetworks })}
      />
    </div>
  );
}

function BridgeListField({
  value,
  onChange,
}: {
  value: ClRouterDesired['bridges'];
  onChange: (next: ClRouterDesired['bridges']) => void;
}) {
  const update = (index: number, name: string) =>
    onChange(value.map((row, i) => (i === index ? { name } : row)));
  return (
    <FormSection title="Bridge" columns={1}>
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada bridge.</p>
      ) : null}
      {value.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: baris bridge tidak punya id stabil
        <div key={index} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              id={`cl-rd-bridge-name-${index}`}
              label={`Nama bridge ${index + 1}`}
              value={row.name}
              onChange={(name) => update(index, name)}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            color="primary"
            size="sm"
            aria-label={`Hapus bridge ${index + 1}`}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            Hapus
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        color="primary"
        size="sm"
        onClick={() => onChange([...value, { name: '' }])}
      >
        Tambah bridge
      </Button>
    </FormSection>
  );
}

function IpAddressListField({
  value,
  bridgeOptions,
  onChange,
}: {
  value: ClRouterDesired['addresses'];
  bridgeOptions: SelectOption[];
  onChange: (next: ClRouterDesired['addresses']) => void;
}) {
  const update = (index: number, patch: Partial<ClIpAddressDesired>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <FormSection title="IP Address" columns={1}>
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada alamat IP.</p>
      ) : null}
      {value.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: baris alamat IP tidak punya id stabil
        <div key={index} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              id={`cl-rd-address-address-${index}`}
              label={`Alamat ${index + 1}`}
              value={row.address}
              placeholder="192.168.88.2/24"
              onChange={(address) => update(index, { address })}
            />
          </div>
          <div className="min-w-0 flex-1">
            <Select
              id={`cl-rd-address-bridge-${index}`}
              label={`Bridge alamat ${index + 1}`}
              options={withOrphanBridge(bridgeOptions, row.bridge)}
              value={row.bridge}
              onValueChange={(bridge) => update(index, { bridge })}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            color="primary"
            size="sm"
            aria-label={`Hapus alamat ${index + 1}`}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            Hapus
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        color="primary"
        size="sm"
        onClick={() => onChange([...value, { address: '', bridge: '' }])}
      >
        Tambah alamat IP
      </Button>
    </FormSection>
  );
}

function DhcpServerListField({
  value,
  bridgeOptions,
  routerDesired,
  network,
  onChange,
}: {
  value: ClRouterDesired['dhcpServers'];
  bridgeOptions: SelectOption[];
  routerDesired: ClRouterDesired;
  network: ClSettings['network'];
  onChange: (next: ClRouterDesired['dhcpServers']) => void;
}) {
  const update = (index: number, patch: Partial<ClDhcpServerDesired>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const setPoolLabel = (index: number, poolLabel: ClDhcpServerDesired['poolLabel']) =>
    update(index, {
      poolLabel,
      lockedAddress:
        poolLabel === 'mikrotik-only' ? (value[index]?.lockedAddress ?? '') : undefined,
    });
  return (
    <FormSection title="DHCP Server" columns={1}>
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada DHCP Server.</p>
      ) : null}
      {value.map((row, index) => {
        const pool =
          row.poolLabel === 'all' ? dhcpServerPoolRanges({ routerDesired, network }, row) : null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: baris DHCP Server tidak punya id stabil
          <div key={index} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <TextField
                  id={`cl-rd-dhcp-name-${index}`}
                  label={`Nama DHCP Server ${index + 1}`}
                  value={row.name}
                  onChange={(name) => update(index, { name })}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                color="primary"
                size="sm"
                aria-label={`Hapus DHCP Server ${index + 1}`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                Hapus
              </Button>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Select
                id={`cl-rd-dhcp-bridge-${index}`}
                label={`Bridge DHCP Server ${index + 1}`}
                options={withOrphanBridge(bridgeOptions, row.bridge)}
                value={row.bridge}
                onValueChange={(bridge) => update(index, { bridge })}
              />
              <Select
                id={`cl-rd-dhcp-pool-label-${index}`}
                label={`Label pool DHCP Server ${index + 1}`}
                options={POOL_LABEL_OPTIONS}
                value={row.poolLabel}
                onValueChange={(next) =>
                  setPoolLabel(index, next as ClDhcpServerDesired['poolLabel'])
                }
              />
              <TextField
                id={`cl-rd-dhcp-lease-${index}`}
                label={`Lease time DHCP Server ${index + 1}`}
                value={row.leaseTime}
                placeholder="1m"
                onChange={(leaseTime) => update(index, { leaseTime })}
              />
              {row.poolLabel === 'mikrotik-only' ? (
                <TextField
                  id={`cl-rd-dhcp-locked-${index}`}
                  label={`Alamat IP terkunci ${index + 1}`}
                  value={row.lockedAddress ?? ''}
                  placeholder="192.168.88.1"
                  onChange={(lockedAddress) => update(index, { lockedAddress })}
                />
              ) : (
                <p className="self-end text-sm text-muted-foreground">IP Pool: {pool ?? '—'}</p>
              )}
            </div>
          </div>
        );
      })}
      <Button
        type="button"
        variant="outline"
        color="primary"
        size="sm"
        onClick={() =>
          onChange([...value, { name: '', bridge: '', poolLabel: 'all', leaseTime: '' }])
        }
      >
        Tambah DHCP Server
      </Button>
    </FormSection>
  );
}

function DhcpNetworkListField({
  value,
  onChange,
}: {
  value: ClRouterDesired['dhcpNetworks'];
  onChange: (next: ClRouterDesired['dhcpNetworks']) => void;
}) {
  const update = (index: number, patch: Partial<ClDhcpNetworkDesired>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <FormSection title="DHCP Network" columns={1}>
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada DHCP Network.</p>
      ) : null}
      {value.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: baris DHCP Network tidak punya id stabil
        <div key={index} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              id={`cl-rd-network-network-${index}`}
              label={`Subnet ${index + 1}`}
              value={row.network}
              placeholder="192.168.88.0/24"
              onChange={(network) => update(index, { network })}
            />
          </div>
          <div className="min-w-0 flex-1">
            <TextField
              id={`cl-rd-network-gateway-${index}`}
              label={`Gateway ${index + 1}`}
              value={row.gateway}
              placeholder="192.168.88.2"
              onChange={(gateway) => update(index, { gateway })}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            color="primary"
            size="sm"
            aria-label={`Hapus DHCP Network ${index + 1}`}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            Hapus
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        color="primary"
        size="sm"
        onClick={() => onChange([...value, { network: '', gateway: '' }])}
      >
        Tambah DHCP Network
      </Button>
    </FormSection>
  );
}
