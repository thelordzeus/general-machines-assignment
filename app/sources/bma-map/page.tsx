import type { Metadata } from 'next';
import Link from 'next/link';
import { sources } from '@/lib/site';
import styles from './map-sources.module.css';

export const metadata: Metadata = {
  title: 'Bangkok map layers | Soi 62',
  description: 'Download the Bangkok Metropolitan Administration map extracts used in the Soi 62 study.',
};

export default function BmaMapSources() {
  return (
    <main className={styles.page}>
      <Link href="/">Back to the Soi 62 study</Link>
      <article>
        <header>
          <h1>Bangkok map layers</h1>
          <p>Map data from the Bangkok Metropolitan Administration (BMA), Department of City Planning and Urban Development.</p>
        </header>
        <section>
          <h2>Soi 62 neighborhood</h2>
          <p>The map uses an extract of the 2025 BMA basemap in local metre coordinates. It includes building footprints and recorded heights (layer 5), road centrelines, edges and surfaces (layers 7–9), and water (layer 11).</p>
          <ul>
            <li><a href="/maps/soi-62-neighborhood.json" download>Download neighborhood map data (JSON)</a></li>
            <li><a href={sources.originalBmaBasemap}>Original BMA basemap service</a></li>
          </ul>
        </section>
        <section id="zoning">
          <h2>Yo.7-10 zoning polygon</h2>
          <p>The study uses feature 337 from layer 1 of the BMA planning service. The <code>zone</code> field in the download contains the polygon in the same local metre grid as the map.</p>
          <ul>
            <li><a href="/sources/bma-map/site-context.json" download>Download site data and zoning polygon (JSON)</a></li>
            <li><a href={sources.originalBmaZone}>Original BMA zoning query</a></li>
          </ul>
        </section>
      </article>
    </main>
  );
}
