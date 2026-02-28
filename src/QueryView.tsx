import { useState, useCallback, useRef } from "react";
import { QueryEngine } from "@comunica/query-sparql-rdfjs";
import { store } from "./graph-data";
import { SPARQL_PREFIXES, exampleQueries } from "./constants";

interface QueryResult {
  variables: string[];
  rows: Record<string, string>[];
  time: number;
}

export function QueryView() {
  const [query, setQuery] = useState(exampleQueries[0]?.query ?? "");
  const [result, setResult] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const engineRef = useRef<QueryEngine | null>(null);

  const runQuery = useCallback(async () => {
    if (!store) {
      setError("Knowledge graph not loaded yet");
      return;
    }

    setRunning(true);
    setError(null);
    setResult(null);

    try {
      if (!engineRef.current) {
        engineRef.current = new QueryEngine();
      }

      const fullQuery = SPARQL_PREFIXES + query;
      const t0 = performance.now();

      const bindingsStream = await engineRef.current.queryBindings(fullQuery, {
        sources: [store],
      });
      const bindings = await bindingsStream.toArray();
      const time = performance.now() - t0;

      if (bindings.length === 0) {
        setResult({ variables: [], rows: [], time });
      } else {
        const variables = [...bindings[0]!.keys()].map((k) => k.value);
        const rows = bindings.map((binding) => {
          const row: Record<string, string> = {};
          for (const v of variables) {
            const term = binding.get(v);
            row[v] = term ? term.value : "";
          }
          return row;
        });
        setResult({ variables, rows, time });
      }
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setRunning(false);
    }
  }, [query]);

  const handleExampleSelect = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const idx = parseInt(e.target.value, 10);
    if (!isNaN(idx) && exampleQueries[idx]) {
      setQuery(exampleQueries[idx].query);
    }
  }, []);

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-4 gap-4">
      {/* Controls */}
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              SPARQL Query
            </label>
            <span className="text-xs text-slate-600">
              Prefixes (game:, prop:, obj:, type:, rdfs:) are auto-prepended
            </span>
          </div>
          <textarea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
            className="h-44 w-full resize-y rounded-md border border-slate-700 bg-slate-900 p-3 font-mono text-sm text-slate-200 placeholder-slate-600 outline-none focus:border-indigo-500"
            placeholder="Enter SPARQL query..."
          />
        </div>
      </div>

      <div className="flex items-center gap-3">
        <select
          onChange={handleExampleSelect}
          className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-300 outline-none"
          defaultValue=""
        >
          <option value="" disabled>
            Load example query...
          </option>
          {exampleQueries.map((eq, i) => (
            <option key={i} value={i}>
              {eq.name}
            </option>
          ))}
        </select>

        <button
          onClick={runQuery}
          disabled={running || !query.trim()}
          className="rounded-md bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
        >
          {running ? "Running..." : "Run Query"}
        </button>

        {result && (
          <span className="text-xs text-slate-500">
            {result.rows.length} results in {result.time.toFixed(0)}ms
          </span>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-md border border-red-900 bg-red-950 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {/* Results table */}
      {result && result.rows.length > 0 && (
        <div className="flex-1 overflow-auto rounded-md border border-slate-700">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 bg-slate-900">
                {result.variables.map((v) => (
                  <th
                    key={v}
                    className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-400"
                  >
                    ?{v}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, i) => (
                <tr key={i} className="border-b border-slate-800 hover:bg-slate-900/50">
                  {result.variables.map((v) => (
                    <td key={v} className="px-3 py-1.5 text-slate-300">
                      {formatValue(row[v] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {result && result.rows.length === 0 && (
        <div className="rounded-md border border-slate-700 p-8 text-center text-slate-500">
          No results found
        </div>
      )}
    </div>
  );
}

function formatValue(value: string): string {
  // Strip common prefixes for readability
  return value
    .replace("urn:game:", "game:")
    .replace("urn:obj:", "")
    .replace("urn:type:", "type:")
    .replace("urn:prop:", "prop:")
    .replace("http://www.w3.org/2000/01/rdf-schema#", "rdfs:")
    .replace("http://www.w3.org/1999/02/22-rdf-syntax-ns#", "rdf:")
    .replace(/-/g, " ");
}
