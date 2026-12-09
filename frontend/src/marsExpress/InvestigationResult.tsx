import { DocLink } from "../DocLink";
import type { Investigation } from "./api";

function dateLabel(start: number) {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(start);
}

function SourceDetails({ document }: { document: Investigation }) {
  const { snapshot, snapshot_sha256: checksum } = document;
  const { source } = snapshot;
  return (
    <details className="mars-provenance">
      <summary>Source and licence</summary>
      <p>{source.attribution}. {source.changes}</p>
      <dl className="mars-summary">
        <dt>Snapshot SHA-256</dt><dd><code>{checksum}</code></dd>
        <dt>Archive</dt><dd>{source.archive.name}</dd>
        <dt>Publisher MD5</dt><dd><code>{source.archive.publisher_md5}</code></dd>
        <dt>Archive SHA-256</dt><dd><code>{source.archive.sha256}</code></dd>
      </dl>
      <ul className="mars-files">{Object.values(source.members).map(file => <li key={file}><code>{file}</code></li>)}</ul>
    </details>
  );
}

export function InvestigationResult({ document }: { document: Investigation }) {
  const { snapshot } = document;
  return (
    <div className="mars-case">
      <div className="mars-case-header">
        <div>
          <h3>{dateLabel(snapshot.window_ms[0])} UTC</h3>
          <p><DocLink href={"https://doi.org/" + snapshot.source.doi}>{snapshot.source.dataset}</DocLink>
            {" · Version " + snapshot.source.version} · <DocLink href={snapshot.source.licence}>CC BY 4.0</DocLink></p>
        </div>
      </div>
      <SourceDetails document={document} />
    </div>
  );
}
