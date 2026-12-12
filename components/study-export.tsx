import { useEffect, useRef, useState } from 'react';
import { Download, FileJson, ImageDown, Printer } from 'lucide-react';
import { site } from '@/lib/site';
import type { EvaluationResponse } from '@/lib/evaluation-response';
import type { Concept, Scenario, StudyEvaluation } from '@/lib/types';
import type { SceneCapture } from './scene-3d';
import { ConceptModel } from './study-overview';

function download(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

export function StudyExport({ capture, scenario, assessment, evaluation, concept, view }: {
  capture: SceneCapture | null; scenario: Scenario; assessment: EvaluationResponse | null; evaluation: StudyEvaluation | null;
  concept: Concept | null; view: '3d' | 'plan';
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [imageError, setImageError] = useState(false);
  const model = view === '3d' && concept ? capture : null;
  useEffect(() => {
    function preview() {
      const img = image.current;
      if (!img) return;
      const url = model?.png();
      if (url) img.src = url;
      else img.removeAttribute('src');
    }
    window.addEventListener('beforeprint', preview);
    return () => window.removeEventListener('beforeprint', preview);
  }, [model]);

  const filename = 'soi-62-' + (concept?.id ?? 'plot');
  function close() { if (menu.current) menu.current.open = false; }
  function data() {
    const blob = new Blob([JSON.stringify({ selected: concept?.id, scenario, assessment }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    download(url, filename + '.json');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    close();
  }
  function png() {
    const url = model?.png();
    if (!url) {
      setImageError(true);
      return;
    }
    download(url, filename + '.png');
    close();
  }
  return <>
    <details ref={menu} className="export-menu popover" onToggle={event => {
      if (!event.currentTarget.open) setImageError(false);
    }}>
      <summary aria-label="Export study" title="Export study"><Download /><span>Export study</span></summary>
      <div className="popover-content">
        <button type="button" onClick={() => { close(); window.print(); }} disabled={!concept}><Printer />Print or save PDF</button>
        <button type="button" onClick={png} disabled={!model}><ImageDown />3D image <small>PNG</small></button>
        <button type="button" onClick={data} disabled={!assessment}><FileJson />Study data <small>JSON</small></button>
        {!concept ? <p>Choose a fitting concept to print or save an image.</p>
          : view === 'plan' ? <p>Open the 3D site view to save an image.</p>
          : !model ? <p role="status">The 3D model is loading. You can print a sketch now or wait for the 3D image.</p>
          : imageError && <p role="alert">Couldn’t capture the 3D image. Please try again.</p>}
      </div>
    </details>
    {concept && evaluation && <article className="print-report">
      <div>Bangkok Envelope &nbsp; / &nbsp; Soi Lat Phrao 62 &nbsp; / &nbsp; {evaluation.mode === 'filed' ? 'Deed 3128' : 'Scenario based on deed 3128'}</div>
      <h1>{concept.name}</h1>
      <p>{concept.description}</p>
      {model && <img alt="Illustrative model" ref={image} onError={event => event.currentTarget.removeAttribute('src')} />}
      <ConceptModel concept={concept} />
      <p>Illustrative design · Building details, planting, cars and lighting are indicative. Parcel corners and road alignments require a survey.</p>
      <table><tbody>
        <tr><th>Zone</th><td>{site.zone}</td><th>Site area</th><td>{evaluation.area.toLocaleString('en')} m²</td></tr>
        <tr><th>Gross floor area</th><td>{concept.floorArea.toLocaleString('en')} m²</td><th>FAR budget</th><td>{evaluation.maxFloorArea?.toLocaleString('en')} m²</td></tr>
        <tr><th>Storeys</th><td>{concept.storeys}</td><th>Roof height</th><td>{Number(concept.height.toFixed(3))} m</td></tr>
        <tr><th>Frontage</th><td>{evaluation.frontageLength.toLocaleString('en')} m</td><th>Road width</th><td>{scenario.roadWidth} m</td></tr>
        <tr><th>Open ground</th><td>{concept.openArea.toLocaleString('en')} m²</td><th>Parking bays</th><td>{concept.parking.length}</td></tr>
      </tbody></table>
      <h2>Scope of the study</h2>
      <p>{evaluation.fullAllowance.explanation}</p>
      <h2 className="print-checks">{concept.name} · Rule checks</h2>
      <table><thead><tr><th>Check</th><th>Finding</th><th>Status</th></tr></thead>
        <tbody>{concept.checks.map(check => <tr key={check.id}><td>{check.label}</td><td>{check.value}</td><td>{check.status}</td></tr>)}</tbody>
      </table>
      <p>Sources include the BMA 2025 map extract, ONEP filings, the 2013 Bangkok plan, the Bangkok building ordinance and Ministerial Regulation 55. Refer to the study for individual sources and assumptions.</p>
    </article>}
  </>;
}
