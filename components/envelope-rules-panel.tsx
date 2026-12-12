import { ArrowUpRight, Layers3 } from 'lucide-react';
import type { ReactNode } from 'react';
import { largeBuildingParkingAreaPerBay } from '@/lib/condo-rules';
import { envelopeRuleIds, envelopeRules, ruleStatusLabel } from '@/lib/envelope-rules';
import { areaOf } from '@/lib/geometry';
import type { Concept, EnvelopeRuleId, OpenSpaceTest, RuleBasis, StudyEvaluation } from '@/lib/types';

const areaNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const detailNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const distanceNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });

export function OpenSpaceBreakdown({ tests }: { tests: OpenSpaceTest[] }) {
  return <div className="open-space-breakdown">
    <h4>Open-space tests</h4>
    <dl>{tests.map((test) => <div key={test.id}>
      <dt>{test.label}{test.governs && <strong> Governing</strong>}</dt>
      <dd>{detailNumber.format(test.ratio * 100)}% of {detailNumber.format(test.basisArea)} m² = {detailNumber.format(test.requiredArea)} m²</dd>
      <dd><a href={test.source.href} target="_blank" rel="noreferrer">{test.source.label}<ArrowUpRight /></a></dd>
    </div>)}</dl>
  </div>;
}

export function EnvelopeRulesPanel({ evaluation, concept, selected, basis, pending, failureFeedback, drawing, onSelect, onBasis }: {
  evaluation: StudyEvaluation | null;
  concept: Concept | null;
  selected: EnvelopeRuleId | null;
  basis: RuleBasis;
  pending: boolean;
  failureFeedback?: ReactNode;
  drawing: boolean;
  onSelect: (id: EnvelopeRuleId | null) => void;
  onBasis: (basis: RuleBasis) => void;
}) {
  const shape = evaluation?.explanation;
  const rules = concept?.explanation.rules ?? shape?.rules;
  const allowance = concept?.allowance;
  const active = selected && rules ? { rule: envelopeRules[selected], result: rules[selected] } : null;
  const reading = active?.result[basis];
  const condoLayout = selected === 'layout' && concept?.id === 'taller-condo' && reading?.used != null ? {
    ground: areaOf(concept.explanation.layoutArea),
    plate: reading.used,
    parkingCap: concept.parking.length * largeBuildingParkingAreaPerBay / concept.storeys,
  } : null;
  const number = active?.rule.unit === 'm' ? distanceNumber : detailNumber;
  const measured = (value: number | null) => value == null ? '—' : `${number.format(value)} ${active?.rule.unit}`;
  const sourceLinks = active ? active.result.sources ?? active.rule.sources ?? [{ label: active.rule.sourceLabel, href: active.rule.source }] : [];
  const openSpaceTests = basis === 'concept' ? concept?.openSpaceTests : allowance?.openSpaceTests;

  return <section className="card rule-panel" aria-labelledby="rule-panel-title" aria-busy={pending}>
    <header className="panel-heading">
      <div className="panel-title"><Layers3 /><h2 id="rule-panel-title">What limits this study?</h2></div>
      {shape && <button type="button" data-usage="combined-rules" className="button combined-rule" aria-pressed={selected === null} onClick={() => onSelect(null)}>Combined</button>}
    </header>
    {shape && rules ? <div className="rule-panel-body">
      {concept && allowance ? <div className="rule-lead">
        <p>Governing the example footprint</p>
        <strong>{allowance.limitingRule}</strong>
        <span>{detailNumber.format(allowance.footprintArea)} m² per floor, {detailNumber.format(allowance.floorArea)} m² GFA</span>
        <span>{shape.storeys} {shape.storeys === 1 ? 'storey' : 'storeys'}, {distanceNumber.format(shape.selectedHeight)} m roof</span>
      </div> : <div className="rule-lead no-rule-fit">
        <strong>Setback and height outline</strong>
        <p>At the selected {distanceNumber.format(shape.selectedHeight)} m roof height.</p>
      </div>}
      <dl className="rule-overview" aria-label="Example envelope limits">
        <div><dt>Setback + height outline</dt><dd>{areaNumber.format(shape.geometricArea)} m²</dd></div>
        <div><dt>Open-space footprint cap</dt><dd>{evaluation?.openSpaceCoverageLimit != null ? `${areaNumber.format(evaluation.openSpaceCoverageLimit)} m²` : '—'}</dd></div>
        <div><dt>FAR cap{allowance && <small>, {ruleStatusLabel[rules.far.status]}</small>}</dt><dd>{evaluation?.maxFloorArea != null ? `${areaNumber.format(evaluation.maxFloorArea)} m² GFA` : '—'}</dd></div>
      </dl>
      {concept && <>
        <div className="segmented rule-basis" role="group" aria-label="Rule measurements describe">
          <button type="button" data-usage="study-example" aria-pressed={basis === 'example'} onClick={() => onBasis('example')}>Study example</button>
          <button type="button" data-usage="selected-concept" aria-pressed={basis === 'concept'} aria-describedby={basis === 'concept' ? 'rule-basis-note' : undefined}
            onClick={() => onBasis('concept')}>Selected concept</button>
        </div>
        {basis === 'concept' && <p className="rule-basis-note" id="rule-basis-note">
          Rule badges describe the example envelope. The measurements for each rule describe the selected concept.
        </p>}
      </>}
      <div className="rule-options" role="group" aria-label="Envelope rules">
        {envelopeRuleIds.map((id) => <button type="button" key={id} aria-pressed={selected === id}
          aria-controls="rule-reading" data-usage={`rule-${id}`} data-rule={id} data-status={rules[id].status} onClick={() => onSelect(id)}>
          <span className="rule-option-name">{envelopeRules[id].shortName}</span>
          <span className="rule-option-status">{ruleStatusLabel[rules[id].status]}</span>
        </button>)}
      </div>
      <div className="rule-detail" id="rule-reading">
        {active && reading && <>
          <div className="rule-detail-heading">
            <h3>{active.rule.name}</h3>
            <span>{concept ? (basis === 'example' ? 'Study example' : concept.name) : 'Scenario limits'}</span>
          </div>
          <dl>{condoLayout ? <>
            <div><dt>Connected ground after paving</dt><dd>{measured(condoLayout.ground)}</dd></div>
            <div><dt>Floor plate used</dt><dd>{measured(condoLayout.plate)}</dd></div>
            <div><dt>Connected ground remaining</dt><dd>{measured(condoLayout.ground - condoLayout.plate)}</dd></div>
            <div><dt>Modeled parking footprint cap</dt><dd>{measured(condoLayout.parkingCap)}</dd></div>
            <div><dt>Margin under parking cap</dt><dd>{measured(condoLayout.parkingCap - condoLayout.plate)}</dd></div>
          </> : <>
            <div><dt>{active.rule.limitLabel}</dt><dd>{measured(reading.limit)}</dd></div>
            <div><dt>{active.rule.usedLabel}</dt><dd>{measured(reading.used)}</dd></div>
            <div><dt>Remaining margin</dt><dd>{measured(reading.margin)}</dd></div>
            {active.result.footprintLimit !== null && active.rule.unit !== 'm' && <div>
              <dt>Footprint cap from this rule</dt><dd>{detailNumber.format(active.result.footprintLimit)} m²</dd>
            </div>}
          </>}</dl>
          {reading.notes?.map((note) => <p key={note} className="rule-detail-note">{note}</p>)}
          {selected === 'street-height' && <p className="rule-detail-note">The plane rises 2 m per metre from the modeled opposite road edge.{concept && ' The vertical line marks clearance above the nearest roof point.'}</p>}
          {selected === 'planting' && <p className="rule-detail-note">The highlight shows unpaved open ground. At least half the open ground must be plantable.</p>}
          {selected === 'open-space' && openSpaceTests && <OpenSpaceBreakdown tests={openSpaceTests} />}
          <div className="rule-sources">
            {sourceLinks.map((source) => <a className="rule-source" key={source.href} href={source.href} target={source.href.startsWith('#') ? undefined : '_blank'} rel="noreferrer">
              {source.label}<ArrowUpRight />
            </a>)}
          </div>
        </>}
      </div>
    </div> : <p className="rule-panel-empty">{failureFeedback ?? (drawing ? 'Finish the plot outline to see its limits.' : pending ? 'Updating rules…' : evaluation?.message ?? 'Rules are unavailable for the current outline.')}</p>}
  </section>;
}
