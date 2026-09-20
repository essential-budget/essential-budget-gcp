'use client';

import { useEffect, useState } from 'react';
import { NumberUtils } from '@my-eb-app/shared';
import {
  CONSULTANT_NAME_MAX,
  CONSULTANT_NOTES_MAX,
  CONSULTANT_TYPE_OPTIONS,
  CreateConsultantSchema,
  consultantTypeLabel,
  type Consultant,
  type ConsultantEquity,
  type ConsultantType,
  type CreateConsultant,
} from '@my-eb-app/admin-shared';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  createConsultant,
  getConsultantEquity,
  listConsultants,
} from '@/lib/consultant-api';
import {
  groupConsultantsByType,
  openContractClosedBy,
} from '@/lib/consultant-groups';
import {
  calendarMonthRange,
  downloadTextFile,
  statementCsv,
  statementFilename,
  statementHtml,
} from '@/lib/consultant-statement';
import { InlineRefusal, RefusalPanel } from '@/app/(app)/support/refusal-panel';
import { LabelledSelect } from '@/app/(app)/support/labelled-select';
import type { Refusal } from '@/app/(app)/support/strings';
import { CONSULTANT_STRINGS } from './strings';

const USD = 'USD';

interface Draft {
  name: string;
  consultantType: ConsultantType;
  startsOn: string;
  endsOn: string;
  equityPercent: string;
  notes: string;
}

const EMPTY_DRAFT: Draft = {
  name: '',
  consultantType: 'social_media',
  startsOn: '',
  endsOn: '',
  equityPercent: '5',
  notes: '',
};

function money(cents: number): string {
  return NumberUtils.formatCurrency(cents, USD);
}

function windowLabel(contract: Consultant): string {
  const end = contract.endsOn ?? CONSULTANT_STRINGS.list.open;
  return `${contract.startsOn} – ${end}`;
}

function draftToBody(draft: Draft): CreateConsultant | null {
  const trimmedPercent = draft.equityPercent.trim();
  const equityPercent = Number(trimmedPercent);
  if (trimmedPercent === '' || !Number.isFinite(equityPercent)) {
    return null;
  }
  const body = {
    name: draft.name,
    consultantType: draft.consultantType,
    startsOn: draft.startsOn,
    endsOn: draft.endsOn.trim() === '' ? null : draft.endsOn,
    equityPercent,
    notes: draft.notes.trim() === '' ? null : draft.notes,
  };
  const parsed = CreateConsultantSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

function ConsultantForm({
  consultants,
  onCreated,
}: {
  consultants: Consultant[];
  onCreated: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);
  const body = draftToBody(draft);

  const submit = async () => {
    if (body === null) return;
    const closing = openContractClosedBy(consultants, body);
    if (closing !== null && (body.endsOn == null || closing.endsOn !== null)) {
      const message = CONSULTANT_STRINGS.add.closeOpen
        .replace('{type}', consultantTypeLabel(closing.consultantType))
        .replace('{name}', closing.name)
        .replace('{window}', windowLabel(closing));
      if (!window.confirm(message)) {
        return;
      }
    }
    setBusy(true);
    setFailure(null);
    const result = await createConsultant(body);
    setBusy(false);
    if (!result.ok) {
      setFailure(result.refusal);
      return;
    }
    setDraft({ ...EMPTY_DRAFT, name: draft.name });
    await onCreated();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{CONSULTANT_STRINGS.add.title}</CardTitle>
        <CardDescription>{CONSULTANT_STRINGS.add.rateNote}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Label htmlFor="consultant-name">{CONSULTANT_STRINGS.add.name}</Label>
        <Input
          id="consultant-name"
          value={draft.name}
          maxLength={CONSULTANT_NAME_MAX}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <Label>{CONSULTANT_STRINGS.add.consultantType}</Label>
        <LabelledSelect
          label={CONSULTANT_STRINGS.add.consultantType}
          value={draft.consultantType}
          options={CONSULTANT_TYPE_OPTIONS}
          onChange={(consultantType) => setDraft({ ...draft, consultantType })}
        />
        <Label htmlFor="consultant-starts">
          {CONSULTANT_STRINGS.add.startsOn}
        </Label>
        <Input
          id="consultant-starts"
          type="date"
          value={draft.startsOn}
          onChange={(event) =>
            setDraft({ ...draft, startsOn: event.target.value })
          }
        />
        <Label htmlFor="consultant-ends">{CONSULTANT_STRINGS.add.endsOn}</Label>
        <Input
          id="consultant-ends"
          type="date"
          value={draft.endsOn}
          onChange={(event) =>
            setDraft({ ...draft, endsOn: event.target.value })
          }
        />
        <p className="text-sm text-muted-foreground">
          {CONSULTANT_STRINGS.add.endsOnHint}
        </p>
        <Label htmlFor="consultant-percent">
          {CONSULTANT_STRINGS.add.equityPercent}
        </Label>
        <Input
          id="consultant-percent"
          type="number"
          min={0.0001}
          max={100}
          step="0.0001"
          value={draft.equityPercent}
          onChange={(event) =>
            setDraft({ ...draft, equityPercent: event.target.value })
          }
        />
        <Label htmlFor="consultant-notes">{CONSULTANT_STRINGS.add.notes}</Label>
        <Textarea
          id="consultant-notes"
          rows={3}
          maxLength={CONSULTANT_NOTES_MAX}
          value={draft.notes}
          onChange={(event) =>
            setDraft({ ...draft, notes: event.target.value })
          }
        />
        {failure !== null && <InlineRefusal refusal={failure} />}
        <Button
          className="self-start"
          disabled={busy || body === null}
          onClick={() => void submit()}
        >
          {CONSULTANT_STRINGS.add.submit}
        </Button>
      </CardContent>
    </Card>
  );
}

function ContractTable({
  consultants,
  selectedId,
  onSelect,
}: {
  consultants: Consultant[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const groups = groupConsultantsByType(consultants);
  if (groups.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {CONSULTANT_STRINGS.list.empty}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {groups.map((typeGroup) => (
        <div key={typeGroup.consultantType}>
          <h2 className="mb-3 text-base font-semibold">{typeGroup.label}</h2>
          <div className="flex flex-col gap-6">
            {typeGroup.people.map((group) => (
              <div key={group.name.toLowerCase()}>
                <h3 className="mb-2 text-sm font-medium">{group.name}</h3>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{CONSULTANT_STRINGS.add.startsOn}</TableHead>
                      <TableHead>{CONSULTANT_STRINGS.add.endsOn}</TableHead>
                      <TableHead>
                        {CONSULTANT_STRINGS.add.equityPercent}
                      </TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.contracts.map((contract) => {
                      const selected = contract.id === selectedId;
                      return (
                        <TableRow
                          key={contract.id}
                          data-state={selected ? 'selected' : undefined}
                        >
                          <TableCell>{contract.startsOn}</TableCell>
                          <TableCell>
                            {contract.endsOn ?? CONSULTANT_STRINGS.list.open}
                          </TableCell>
                          <TableCell>{contract.equityPercent}%</TableCell>
                          <TableCell>
                            <Button
                              variant={selected ? 'secondary' : 'outline'}
                              size="sm"
                              aria-pressed={selected}
                              onClick={() => onSelect(contract.id)}
                            >
                              {selected
                                ? CONSULTANT_STRINGS.list.selected
                                : CONSULTANT_STRINGS.list.select}
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CostLine({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="flex justify-between text-sm">
      <span>{label}</span>
      <span>{money(cents)}</span>
    </div>
  );
}

function StatementPanel({
  consultants,
  selectedId,
}: {
  consultants: Consultant[];
  selectedId: string | null;
}) {
  const month = calendarMonthRange();
  const [from, setFrom] = useState(month.from);
  const [to, setTo] = useState(month.to);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);
  const [equity, setEquity] = useState<ConsultantEquity | null>(null);
  const selected = consultants.find((row) => row.id === selectedId) ?? null;

  const load = async () => {
    if (selectedId === null) return;
    setBusy(true);
    setFailure(null);
    const result = await getConsultantEquity(selectedId, { from, to });
    setBusy(false);
    if (!result.ok) {
      setEquity(null);
      setFailure(result.refusal);
      return;
    }
    setEquity(result.data);
  };

  if (selected === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {CONSULTANT_STRINGS.statement.pick}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        {selected.name} · {consultantTypeLabel(selected.consultantType)} ·{' '}
        {windowLabel(selected)} · {selected.equityPercent}%
      </p>
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="statement-from">
            {CONSULTANT_STRINGS.statement.from}
          </Label>
          <Input
            id="statement-from"
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="statement-to">
            {CONSULTANT_STRINGS.statement.to}
          </Label>
          <Input
            id="statement-to"
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
        <Button
          className="self-end"
          disabled={busy}
          onClick={() => void load()}
        >
          {CONSULTANT_STRINGS.statement.load}
        </Button>
      </div>
      {failure !== null && <InlineRefusal refusal={failure} />}
      {equity !== null && (
        <>
          <div className="flex flex-col gap-1 rounded-lg border p-3">
            <div className="flex justify-between text-sm">
              <span>{CONSULTANT_STRINGS.statement.book}</span>
              <span>{equity.bookSubscriptions}</span>
            </div>
            <CostLine
              label={CONSULTANT_STRINGS.statement.revenue}
              cents={equity.revenueCents}
            />
            <CostLine
              label={CONSULTANT_STRINGS.statement.ai}
              cents={equity.aiCostCents}
            />
            <CostLine
              label={CONSULTANT_STRINGS.statement.plaid}
              cents={equity.plaidCostCents}
            />
            <CostLine
              label={CONSULTANT_STRINGS.statement.paddle}
              cents={equity.paddleFeeCents}
            />
            <CostLine
              label={CONSULTANT_STRINGS.statement.hosting}
              cents={equity.hostingCostCents}
            />
            <CostLine
              label={CONSULTANT_STRINGS.statement.costs}
              cents={equity.totalCostCents}
            />
            <CostLine
              label={CONSULTANT_STRINGS.statement.profit}
              cents={equity.profitCents}
            />
            <div className="flex justify-between text-sm font-medium">
              <span>{CONSULTANT_STRINGS.statement.owed}</span>
              <span>{money(equity.equityOwedCents)}</span>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {CONSULTANT_STRINGS.statement.internals}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() =>
                downloadTextFile(
                  statementFilename(equity, 'csv'),
                  statementCsv(equity),
                  'text/csv;charset=utf-8',
                )
              }
            >
              {CONSULTANT_STRINGS.statement.downloadCsv}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                downloadTextFile(
                  statementFilename(equity, 'html'),
                  statementHtml(equity),
                  'text/html;charset=utf-8',
                )
              }
            >
              {CONSULTANT_STRINGS.statement.downloadHtml}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function ConsultantsDesk() {
  const [consultants, setConsultants] = useState<Consultant[] | null>(null);
  const [failure, setFailure] = useState<Refusal | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = async () => {
    const result = await listConsultants();
    if (!result.ok) {
      setConsultants(null);
      setFailure(result.refusal);
      return;
    }
    setFailure(null);
    setConsultants(result.data.consultants);
  };

  useEffect(() => {
    let live = true;
    void listConsultants().then((result) => {
      if (!live) return;
      if (!result.ok) {
        setConsultants(null);
        setFailure(result.refusal);
        return;
      }
      setFailure(null);
      setConsultants(result.data.consultants);
    });
    return () => {
      live = false;
    };
  }, []);

  if (failure !== null && consultants === null) {
    return <RefusalPanel refusal={failure} onRetry={() => void load()} />;
  }

  if (consultants === null) {
    return (
      <Skeleton
        className="h-40 w-full"
        aria-label={CONSULTANT_STRINGS.state.loading}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <ConsultantForm consultants={consultants} onCreated={load} />
      <Card>
        <CardHeader>
          <CardTitle>{CONSULTANT_STRINGS.list.title}</CardTitle>
        </CardHeader>
        <CardContent>
          <ContractTable
            consultants={consultants}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{CONSULTANT_STRINGS.statement.title}</CardTitle>
        </CardHeader>
        <CardContent>
          <StatementPanel
            key={selectedId ?? 'none'}
            consultants={consultants}
            selectedId={selectedId}
          />
        </CardContent>
      </Card>
    </div>
  );
}
