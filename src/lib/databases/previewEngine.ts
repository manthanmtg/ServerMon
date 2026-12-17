import {
  collection,
  previewRequest,
  previewResponse,
  type PreviewRequest,
} from '@/modules/databases/preview';
import { queryApplication, type EngineInput } from './engine';

// One hex-encoded UTF-8 value per line avoids client-specific escaping of JSON,
// tabs, backslashes and newlines. Stay below the engine's 128 KiB output limit.
const limit = 1024;
const mongoPrint = `const emit = text => print(Buffer.from(text.slice(0,${limit + 1}),'utf8').toString('hex'));`;
const pg = (sql: string) =>
  "BEGIN READ ONLY; SET LOCAL search_path=pg_catalog; SET LOCAL statement_timeout='5s'; " +
  sql +
  '; COMMIT;';
const mysql = (sql: string) =>
  'SET SESSION MAX_EXECUTION_TIME=5000; SET SESSION lock_wait_timeout=5; START TRANSACTION READ ONLY; ' +
  sql +
  '; COMMIT;';
const tableFilter = "TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'";

function decode(output: string) {
  if (!output) return [];
  return output.split('\n').map((line) => {
    if (!/^(?:[a-fA-F0-9]{2})+$/.test(line)) throw new Error('Invalid preview');
    return Buffer.from(line, 'hex').toString('utf8');
  });
}

export async function previewEngine(input: EngineInput, request: PreviewRequest) {
  const { table, offset } = previewRequest.parse(request);
  const engine = input.templateId;
  const database = input.databaseName;
  const max = table ? 10 : 50;
  const page = `LIMIT ${max + 1} OFFSET ${offset}`;
  const run = async (statement: string, parameter?: string) =>
    decode(await queryApplication(input, statement, parameter));
  if (!table) {
    const names = await run(
      engine === 'postgres'
        ? pg(`
      SELECT encode(convert_to(json_build_object('namespace',n.nspname,'name',c.relname)::text,'UTF8'),'hex')
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE c.relkind IN ('r','p') AND NOT c.relispartition
      AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND has_table_privilege(c.oid,'SELECT') ORDER BY n.nspname,c.relname ${page}`)
        : engine === 'mysql'
          ? mysql(
              `SELECT HEX(JSON_OBJECT('name', TABLE_NAME)) FROM information_schema.TABLES WHERE ${tableFilter} ORDER BY TABLE_NAME ${page}`
            )
          : `${mongoPrint}
        const list=app.getCollectionInfos({type:'collection'},{nameOnly:true}).map(x=>x.name).filter(n=>!n.startsWith('system.')).sort();
        list.slice(${offset},${offset + max + 1}).forEach(name=>emit(JSON.stringify({name}))); void 0;`
    );
    const tables = names.slice(0, max).flatMap((text) => {
      const parsed = collection.safeParse(JSON.parse(text));
      return parsed.success ? [parsed.data] : [];
    });
    return previewResponse.parse({ engine, database, tables, rows: [], more: names.length > max });
  }

  const { name, namespace } = table;
  let records: string[];
  if (engine === 'mongo') {
    if (namespace || name.startsWith('system.')) throw new Error('Invalid collection');
    records = await run(
      `${mongoPrint}
      if(!app.getCollectionInfos({name:replacement,type:'collection'}).length)quit(1);
      app.getCollection(replacement).find({}).maxTimeMS(5000).skip(${offset}).limit(${max + 1}).forEach(doc=>emit(EJSON.stringify(doc))); void 0;`,
      name
    );
  } else if (engine === 'postgres') {
    if (!namespace || namespace.startsWith('pg_') || namespace === 'information_schema')
      throw new Error('Invalid schema');
    // The strict identifier alphabet excludes quotes, backslashes and control characters.
    const rel = '"' + namespace + '"."' + name + '"';
    const allowed = await queryApplication(
      input,
      pg(
        `SELECT 1 FROM pg_class WHERE oid='${rel}'::regclass AND relkind IN ('r','p') AND NOT relispartition`
      )
    );
    if (allowed !== '1') throw new Error('Invalid table');
    records = await run(
      pg(
        `SELECT encode(convert_to(left(row_to_json(t)::text,${limit + 1}),'UTF8'),'hex') FROM ${rel} AS t ${page}`
      )
    );
  } else {
    if (namespace) throw new Error('Invalid table');
    const columns = await run(
      mysql(`SELECT HEX(COLUMN_NAME) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
      AND TABLE_NAME='${name}' AND EXISTS(SELECT 1 FROM information_schema.TABLES WHERE ${tableFilter} AND TABLE_NAME='${name}')
      ORDER BY ORDINAL_POSITION LIMIT 65`)
    );
    if (!columns.length || columns.length > 64) throw new Error('Unsupported table');
    const fields = columns.map((column) => {
      // Validate catalog values too, before using them as identifiers.
      collection.parse({ name: column });
      return "'" + column + "',CAST(`" + column + '` AS CHAR CHARACTER SET utf8mb4)';
    });
    records = await run(
      mysql(
        'SELECT HEX(LEFT(CAST(JSON_OBJECT(' +
          fields.join(',') +
          ') AS CHAR CHARACTER SET utf8mb4),' +
          (limit + 1) +
          ')) FROM `' +
          name +
          '` ' +
          page
      )
    );
  }
  const rows = records
    .slice(0, max)
    .map((text) =>
      Array.from(text).length > limit ? Array.from(text).slice(0, limit).join('') + '…' : text
    );
  return previewResponse.parse({ engine, database, rows, tables: [], more: records.length > max });
}
