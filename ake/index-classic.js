// Patched copy of @shiguredo/ake 2026.1.0-canary.7 index.js (Apache-2.0): classic SharedWorker, or a dedicated Worker when __akeWorkerMode is "dedicated".
import { $ as normalizePartitionHistory, A as verifyDeletionVector, B as IcebergCatalog, D as callInitializedWasm, E as ensurePackagedWasm, F as partitionSpecsOfMetadata, G as ParquetEncryptor, H as lastUpdatedMsOf, I as shreddedColumnsOf, J as currentPartitionOf, K as decryptParquet, L as shreddingPropertiesOf, M as deletedFilesOf, N as expectedPartitionSpecs, P as partitionHistoryOfMetadata, Q as normalizePartition, R as tableKindOfMetadata, S as readParquetColumns, U as toIcebergCatalogRecord, V as fromCatalogStatistics, W as ake_wasm_bg_default, X as isSingleTimePartition, Y as isSamePartitionDefinition, Z as isTimeTransformName, _t as importEncryptionKey, at as RowBuffer, c as readRecordCountOf, ct as ensureRewritableDefaults, dt as mergeDefaults, et as partitionHistoryOf, f as UnsupportedFormatError, ft as transferablesOf, gt as encrypt, ht as decrypt, it as jsonShreddedKeysOf, j as catalogFieldsOf, k as buildDeletionVectors, l as registerEncryptedSnapshot, lt as fieldsOf, m as matchesIcebergSchema, mt as wireDefaultsOf, n as buildHistorySnapshot, nt as JsonTable, ot as columnsFromBatch, p as fieldsForJson, pt as validateName, q as splitParquet, r as buildIcebergFromFields, rt as jsonColumnsOf, s as readIcebergFile, st as defaultsOf, t as buildDeleteSnapshot, tt as validatePartition, u as writeIcebergFile, ut as hasDefaultValue, vt as validateEncryptionKey, w as readParquetVariants, z as userFieldsOfMetadata } from "./export-5940c83a.js";
// src/lock.ts
/** ロックの名前の接頭辞 */
const LOCK_PREFIX = "ake:";
/** ロックを取得できなかったことを表す値 */
const UNAVAILABLE = "unavailable";
/** ストアのディレクトリに対応するロックの名前 */
function storeLockName(directory) {
	return `${LOCK_PREFIX}${directory}`;
}
/**
* ストアのスナップショットを読むときに保持するロックの名前
*
* 読み取り側は共有ロックを保持し、コンパクションやリテンションの削除は排他ロックを
* 取る。同じ名前を使うことで、読み取り中にファイルが削除されるのを防ぐ。
*/
function snapshotLockName(directory) {
	return `${LOCK_PREFIX}snapshot:${directory}`;
}
/** Iceberg カタログの読み書きを直列化するロックの名前 */
function catalogLockName(catalogName) {
	return `${LOCK_PREFIX}iceberg-catalog:${catalogName}`;
}
/**
* 指定した名前とモードのロックを取得する
*
* 取得できた場合はロックを解放する関数を返す。解放する関数は、Web Locks がロックを
* 実際に解放するまで解決しない Promise を返す。返された関数を複数回呼んでもよい。
*
* 根拠: Web Locks API (W3C Working Draft) の 2.4 節 "Locks" と 3.2 節 "LockManager class"。
* 共有ロックは、同じ名前の排他ロックを待たせる。コールバックが返した Promise が解決する
* まで、ロックは保持され続ける。Working Draft であり、将来変更される可能性がある。
*/
function acquireLockWithMode(name, mode) {
	const acquired = Promise.withResolvers();
	const settled = Promise.withResolvers();
	const hold = async () => {
		const released = Promise.withResolvers();
		let done = false;
		acquired.resolve(async () => {
			if (!done) {
				done = true;
				released.resolve();
			}
			await settled.promise;
		});
		await released.promise;
	};
	const request = async () => {
		try {
			await navigator.locks.request(name, { mode }, hold);
		} catch (error) {
			acquired.reject(error instanceof Error ? error : new Error(String(error)));
		} finally {
			settled.resolve();
		}
	};
	request();
	return acquired.promise;
}
/** スナップショットの読み取り中に保持する共有ロックを取得する */
function acquireReadLock(name) {
	return acquireLockWithMode(name, "shared");
}
/** カタログの更新中に保持する排他ロックを取得する */
function acquireWriteLock(name) {
	return acquireLockWithMode(name, "exclusive");
}
/**
* ストアのディレクトリに対する排他ロックを取得する
*
* 取得できた場合はロックを解放する関数を返す。他のワーカーやエンジンが保持している場合は
* "unavailable" を返す。解放する関数は、Web Locks がロックを実際に解放するまで解決しない
* Promise を返す。解放を待ってから、次に同じストアを開く処理へ進むために使う。ロックの
* 要求そのものに失敗した場合は、取得できなかったことを表す "unavailable" ではなく、
* その原因の例外でリジェクトする。
*
* 同じストアを開くタブは同じワーカーにつながるが、スクリプトの URL が異なると別のワーカーに
* なる。ページを更新している途中で、古いスクリプトのタブと新しいスクリプトのタブが
* 混ざった場合などである。そのときに 2 つのエンジンが同じストアへ書き込まないようにする。
*
* 根拠: Web Locks API (W3C Working Draft) の 2.4 節 "Locks" と 3.2 節 "LockManager class"。
* ロックは、コールバックが返した Promise (waiting promise) が解決すると解放される。
* request() が返した Promise (released promise) が解決するのは、ロックが解放された後で
* ある。`ifAvailable` を指定すると、取得できない場合に待たずに null でコールバックが
* 呼ばれる。Working Draft であり、将来変更される可能性がある。
*/
function acquireLock(directory) {
	const { promise: acquired, resolve: resolveAcquired, reject: rejectAcquired } = Promise.withResolvers();
	const { promise: settled, resolve: resolveSettled } = Promise.withResolvers();
	const hold = async (lock) => {
		if (lock === null) {
			resolveAcquired(UNAVAILABLE);
			return;
		}
		const { promise: requested, resolve: release } = Promise.withResolvers();
		resolveAcquired(async () => {
			release();
			await settled;
		});
		await requested;
	};
	const request = async () => {
		try {
			await navigator.locks.request(storeLockName(directory), { ifAvailable: true }, hold);
		} catch (error) {
			rejectAcquired(error instanceof Error ? error : new Error(String(error)));
		} finally {
			resolveSettled();
		}
	};
	request();
	return acquired;
}
// src/messages.ts
/**
* JSON テーブルのスキーマを、照合に使う形にする
*
* 型付きのカラムの並び、payload のカラム名、Shredding するキーの並びを含める。
* ワーカーが受け取る `createJsonTable` の依頼と、高レベル API が持つ `JsonSchema` の
* どちらからも同じ形を作れるよう、1 つの実装にまとめる。キーの順序も、照合に使う
* 文字列表現を等しくするために固定する。
*/
function jsonSchemaDefinitionPartsOf(columns, payload, shredded) {
	return {
		type: "createJsonTable",
		columns,
		payload,
		shredded
	};
}
/** JSON テーブルのスキーマを、照合に使う文字列表現にする */
function jsonSchemaDefinitionOfColumns(columns, payload, shredded) {
	return JSON.stringify(jsonSchemaDefinitionPartsOf(columns, payload, shredded));
}
/**
* JsonSchema から、JSON テーブルのスキーマの照合に使う文字列表現にする
*
* 高レベル API が持つスキーマと、ワーカーが受け取る `createJsonTable` の依頼が、
* 同じ文字列表現になるようにする。partition spec は含めない。
*/
function jsonTableSchemaDefinitionOf(schema) {
	const columns = jsonColumnsOf(schema);
	return jsonSchemaDefinitionOfColumns(columns, schema.payload, jsonShreddedKeysOf(schema, columns));
}
/**
* テーブル種別とスキーマの照合に使う値。カラムの順序も定義の一部である
*
* partition spec は含めない。スキーマの不一致と partition spec の不一致を区別して
* 判定するために使う。
*/
function tableSchemaDefinitionPartsOf(request) {
	return request.type === "createTable" ? {
		type: request.type,
		fields: request.fields
	} : jsonSchemaDefinitionPartsOf(request.columns, request.payload, request.shredded);
}
/** テーブル種別とスキーマ、partition spec の照合に使う文字列表現 */
function tableDefinitionOf(request) {
	return JSON.stringify({
		...tableSchemaDefinitionPartsOf(request),
		partition: request.partition ?? [{ transform: "hour" }]
	});
}
/**
* スキーマが、既存のカラムを変えずに末尾へ追加する形になっているかどうかを返す
*
* 追加するカラムに既定値が必要かどうかは、呼び出し側が確かめる。
*/
function fieldsExtend(current, next) {
	return next.length > current.length && current.every((field, index) => {
		const other = next[index];
		return other !== void 0 && field.name === other.name && field.type === other.type && field.nullable === other.nullable;
	});
}
/**
* 末尾へ追加するカラムのうち、既定値の無いものの名前を返す
*
* `current` から `next` へ末尾へのカラム追加で広げるとき、NULL を許容しないカラムには
* 既存の行を埋める既定値が要る。`current` の長さより後ろのカラムだけを対象にする。
* 既定値があるかどうかは呼び出し側が決める。低レベル API は値そのものを、ワーカーは
* メッセージに載った文字列を持つためである。
*/
function missingDefaultsOf(current, next, hasDefault) {
	const missing = [];
	for (const field of next.slice(current.length)) if (!field.nullable && !hasDefault(field.name)) missing.push(field.name);
	return missing;
}
/** 同名のテーブルが異なる定義で登録されている */
function tableDefinitionConflict(name) {
	return /* @__PURE__ */ new Error(`table is already open with a different definition: name=${name}`);
}
// src/base64url.ts
/** URL-safe base64 のアルファベット */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** base64url の 1 文字に入るビット数のマスク (下位 6 bit) */
const SIX_BITS = 63;
/** 1 バイトに収めるためのマスク (下位 8 bit) */
const BYTE_MASK = 255;
/** URL-safe base64 の 1 文字を、6 bit の値に対応させる表 */
const VALUES = new Map(ALPHABET.split("").map((character, index) => [character, index]));
/** 復号したバイト列を UTF-8 の文字列として読む。読めなければ undefined を返す */
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
/**
* 文字列を URL-safe base64 (パディングなし) にする
*
* UTF-8 のバイト列を符号化するため、Unicode も空文字列も一意な文字列になる。
*/
function encodeBase64Url(text) {
	const bytes = new TextEncoder().encode(text);
	let encoded = "";
	for (let index = 0; index < bytes.length; index += 3) {
		const remaining = bytes.length - index;
		const bits = (bytes[index] ?? 0) << 16 | (remaining > 1 ? bytes[index + 1] ?? 0 : 0) << 8 | (remaining > 2 ? bytes[index + 2] ?? 0 : 0);
		encoded += ALPHABET[bits >> 18 & SIX_BITS];
		encoded += ALPHABET[bits >> 12 & SIX_BITS];
		if (remaining > 1) encoded += ALPHABET[bits >> 6 & SIX_BITS];
		if (remaining > 2) encoded += ALPHABET[bits & SIX_BITS];
	}
	return encoded;
}
/**
* URL-safe base64 (パディングなし) の文字列を元の文字列に戻す
*
* 書き出した表現と一致する場合だけ受け付ける。復号できない場合は undefined を返す。
*/
function decodeBase64Url(encoded) {
	if (encoded.length % 4 === 1) return;
	const bytes = [];
	for (let index = 0; index < encoded.length; index += 4) {
		let bits = 0;
		let characters = 0;
		for (let offset = 0; offset < 4 && index + offset < encoded.length; offset += 1) {
			const value = VALUES.get(encoded[index + offset] ?? "");
			if (value === void 0) return;
			bits |= value << 18 - 6 * offset;
			characters += 1;
		}
		for (let offset = 0; offset < characters - 1; offset += 1) bytes.push(bits >> 16 - 8 * offset & BYTE_MASK);
	}
	let text;
	try {
		text = UTF8_DECODER.decode(new Uint8Array(bytes));
	} catch {
		return;
	}
	if (encodeBase64Url(text) !== encoded) return;
	return text;
}
// src/segment_path.ts
/**
* パーティションのディレクトリ名の表現。
*
* 時間 transform は開始時刻 (先頭に 0 を付けない 10 進数)、Int64 の identity transform は
* `i64_` に続く Int64 の two's complement の 16 桁 16 進数、String の identity transform は
* `s_` に続く UTF-8 の URL-safe base64 (パディングなし)、bucket transform は `bucket_` に
* 続く 10 進数、void transform は `void`、値 transform のソースが NULL である行は `null`
* である。
*
* 複数フィールドの spec では、各フィールドのコンポーネントを `.` で結合する。時間
* transform のコンポーネントには、複合キーでは `t` の接頭辞を付ける (`t3600000.s_YWJj`)。
* ファイル名の連番は最低 6 桁にそろえる。
*
* partition spec を変えたテーブルでは、spec 1 以降のディレクトリ名の先頭に `v<specId>_` が
* 付く (`v1_t3600000.s_YWJj`)。spec 0 は既存の保存パスとの互換性のために付けない。
*/
const SEALED_SEGMENT_PATTERN = /^tables\/(?<table>[A-Za-z0-9_-]{1,64})\/p\/(?<partition>[^/]+)\/(?<first>[0-9]{6,20})(?:-(?<last>[0-9]{6,20}))?\.parquet$/u;
/** コンポーネント 1 つの表現。複合キーのコンポーネントは、この形のどれかである */
const COMPONENT_PATTERN = /^(?:t(?:0|[1-9][0-9]{0,19})|i64_[0-9a-f]{16}|s_[A-Za-z0-9_-]*|bucket_(?:0|[1-9][0-9]{0,9})|void|null)$/u;
/** 単一フィールドの、各コンポーネントの表現 */
const TIME_COMPONENT_PATTERN = /^(?:0|[1-9][0-9]{0,19})$/u;
const IDENTITY_COMPONENT_PATTERN = /^i64_[0-9a-f]{16}$/u;
const STRING_IDENTITY_COMPONENT_PATTERN = /^s_[A-Za-z0-9_-]*$/u;
const BUCKET_COMPONENT_PATTERN = /^bucket_(?:0|[1-9][0-9]{0,9})$/u;
/** パスのコンポーネントの区切り */
const COMPONENT_SEPARATOR = ".";
/** パスに入る数値の上限 */
const MAX_U64 = 18446744073709551615n;
/** bucket の値の上限 */
const MAX_U32 = 4294967295n;
/** identity transform の値の 16 進表記の桁数 */
const IDENTITY_DIGITS = 16;
/** パーティションのフィールドの最大の数。Rust 側の `MAX_PARTITION_FIELDS` と同じ値である */
const MAX_PARTITION_FIELDS = 32;
/** パーティションのディレクトリ名に付く、spec ID の接頭辞の表現 */
const SPEC_ID_PREFIX_PATTERN = /^v(?<specId>0|[1-9][0-9]{0,9})_(?<name>.+)$/u;
/** 確定済みセグメントとして正しい相対パスであれば、そのパーティションを返す */
function parseSealedSegmentPath(path) {
	const match = SEALED_SEGMENT_PATTERN.exec(path);
	const groups = match?.groups;
	if (match?.[0] !== path || groups === void 0) return;
	const { table, partition, first, last } = groups;
	if (table === void 0 || partition === void 0 || first === void 0) return;
	if (parseSequenceRange(first, last) === void 0) return;
	return parsePartitionName(table, partition);
}
/** セグメントのファイル名の連番の範囲を解釈する */
function parseSequenceRange(first, last) {
	const firstSequence = BigInt(first);
	const lastSequence = last === void 0 ? firstSequence : BigInt(last);
	if (lastSequence > MAX_U64 || firstSequence.toString().padStart(6, "0") !== first || last !== void 0 && (lastSequence <= firstSequence || lastSequence.toString().padStart(6, "0") !== last)) return;
	return {
		first: firstSequence,
		last: lastSequence
	};
}
/**
* パーティションのディレクトリ名を解釈する
*
* `.` を含む名前は複合キーであり、各コンポーネントは型付きの表現でなければならない。
* `.` を含まない名前は単一フィールドのキーであり、時間 transform のコンポーネントには
* 接頭辞を付けない。書き出した表現と一致しない名前は受け付けない。
*/
function parsePartitionName(table, name) {
	let specId = 0;
	let remainder = name;
	const prefix = SPEC_ID_PREFIX_PATTERN.exec(name)?.groups;
	if (prefix?.["name"] !== void 0 && prefix["specId"] !== void 0) {
		const parsed = Number(prefix["specId"]);
		if (!Number.isSafeInteger(parsed) || parsed === 0 || parsed > 0xffffffff) return;
		specId = parsed;
		remainder = prefix["name"];
	}
	const components = remainder;
	const withSpec = (fields) => specId === 0 ? {
		table,
		...fields
	} : {
		table,
		specId,
		...fields
	};
	if (name.includes(COMPONENT_SEPARATOR)) {
		const parts = components.split(COMPONENT_SEPARATOR);
		if (parts.length > MAX_PARTITION_FIELDS || parts.some((component) => !COMPONENT_PATTERN.test(component))) return;
		return withSpec({});
	}
	if (components === "void") return withSpec({ partitionVoid: true });
	if (components === "null") return withSpec({ partitionNull: true });
	const identity = IDENTITY_COMPONENT_PATTERN.test(components) ? components.slice(4) : void 0;
	if (identity !== void 0) {
		const value = BigInt.asIntN(64, BigInt(`0x${identity}`));
		if (BigInt.asUintN(64, value).toString(16).padStart(IDENTITY_DIGITS, "0") !== identity) return;
		return withSpec({ partitionIdentity: value });
	}
	if (STRING_IDENTITY_COMPONENT_PATTERN.test(components)) {
		const value = decodeBase64Url(components.slice(2));
		if (value === void 0) return;
		return withSpec({ partitionStringIdentity: value });
	}
	if (BUCKET_COMPONENT_PATTERN.test(components)) {
		const bucket = components.slice(7);
		const value = BigInt(bucket);
		if (value > MAX_U32) return;
		return withSpec({ partitionBucket: Number(value) });
	}
	if (!TIME_COMPONENT_PATTERN.test(components)) return;
	return withSpec({ partitionStartMs: BigInt(components) });
}
/**
* パーティションのディレクトリ名として正しいかどうかを返す
*
* spec ID の接頭辞を含めて確かめる。空のパーティションのディレクトリを削除してよいかの
* 判定に使う。
*/
function isPartitionDirectoryName(name) {
	return parsePartitionName("t", name) !== void 0;
}
// src/encryption/errors.ts
/**
* 鍵が合わない、鍵が無い、検証値が壊れている、または暗号化を後付けしようとした
*
* 認証付き暗号では、鍵の不一致と暗号文の破損を区別できない。どちらもこのエラーになる。
*/
var StoreEncryptionError = class extends Error {
	constructor(message, options) {
		super(message, options);
		this.name = "StoreEncryptionError";
	}
};
// src/persistence.ts
/** 永続化を要求できるかどうかを判定する。ワーカーの中では要求できない */
function canPersist(storage) {
	return "persist" in storage && typeof storage.persist === "function";
}
/**
* ブラウザにストレージの永続化を要求する
*
* 認めるかどうかはブラウザが決める。許可のダイアログを表示するブラウザでは、利用者が
* 答えるまで結果が決まらないため、結果を待たずに戻る。結果は readStorageStatus() で
* 確かめられる。すでに永続化されている場合は、要求しない。
*/
async function requestPersistence() {
	const { storage } = navigator;
	if (await storage.persisted() || !canPersist(storage)) return;
	const request = async () => {
		try {
			await storage.persist();
		} catch {}
	};
	request();
}
/** ストレージが永続化されているかどうかと、容量の見積もりを取得する */
async function readStorageStatus() {
	const { storage } = navigator;
	const [persisted, estimate] = await Promise.all([storage.persisted(), storage.estimate()]);
	return {
		persisted,
		usageBytes: estimate.usage,
		quotaBytes: estimate.quota
	};
}
// src/retention.ts
/** 保持期間として正しい、正の安全な整数かどうかを確かめる */
function validateAge(age, location) {
	if (!Number.isSafeInteger(age) || age < 1) throw new RangeError(`invalid ${location}: expected a positive safe integer, actual=${age}`);
}
/**
* 保持期間を検証し、指定順序に依存しない設定を返す
*
* ここでは値の範囲と、テーブルごとの値がストア全体の値以下であることだけを検証する。
* 保持期間がテーブルの時間 transform のウィンドウの幅以上であることは、テーブルの時間単位が
* 分かるテーブルの登録と復旧のときに検証する。ストア全体の設定だけでは、時間の単位を
* 決められないためである。低レベルの `Store` は、リテンションを渡してエンジンを起動する
* ときにエンジンが検証する。高レベルの Iceberg のストアは、エンジンのリテンションを無効に
* して起動するため、`openTable()`、`openJsonTable()`、`alterPartition()` の登録前と変更前に
* 自分で検証する。
*/
function normalizeRetention(retention) {
	if (retention === void 0 || retention === false) return;
	if (retention === null || typeof retention !== "object" || Array.isArray(retention)) throw new TypeError("invalid retention: expected an object with maxAgeMs or tableMaxAgeMs");
	for (const key of Object.keys(retention)) if (key !== "maxAgeMs" && key !== "tableMaxAgeMs") throw new TypeError(`unknown option: retention.${key}`);
	const { maxAgeMs, tableMaxAgeMs } = retention;
	if (maxAgeMs !== void 0) validateAge(maxAgeMs, "retention.maxAgeMs");
	if (tableMaxAgeMs !== void 0 && (tableMaxAgeMs === null || typeof tableMaxAgeMs !== "object" || Array.isArray(tableMaxAgeMs))) throw new TypeError("invalid retention.tableMaxAgeMs: expected a record of table names and ages");
	const entries = Object.entries(tableMaxAgeMs ?? {});
	for (const [name, age] of entries) {
		validateName("table", name);
		const location = `retention.tableMaxAgeMs.${name}`;
		validateAge(age, location);
		if (maxAgeMs !== void 0 && age > maxAgeMs) throw new RangeError(`invalid ${location}: expected at most retention.maxAgeMs (${maxAgeMs}), actual=${age}`);
	}
	if (entries.length === 0) return maxAgeMs === void 0 ? void 0 : { maxAgeMs };
	const tables = Object.fromEntries(entries.toSorted(([left], [right]) => left < right ? -1 : 1));
	return maxAgeMs === void 0 ? { tableMaxAgeMs: tables } : {
		maxAgeMs,
		tableMaxAgeMs: tables
	};
}
// src/storage/encryption.ts
/** 検証値の平文は 1 バイトの版番号 */
const VERSION = 1;
/** 認証に失敗したときは、鍵の不一致とファイルの破損を区別できない */
const BINDING_ERROR = "store encryption key mismatch or corrupted binding";
/** 検証値が別の用途の暗号文や、同じ鍵を使う別のストアの検証値と入れ替わるのを防ぐ */
function bindingAad(directory) {
	return new TextEncoder().encode(`ake:store-encryption:${directory}`);
}
/** 暗号化を有効にする初回だけ、ストアに保存する検証値を作る */
async function createEncryptionBinding(directory, key) {
	validateEncryptionKey(key);
	return new Blob(await encrypt(key, bindingAad(directory), Uint8Array.of(VERSION)));
}
/** 再起動時や別タブの接続時に、鍵の有無と、渡された鍵で検証値を復号できることを確かめる */
async function verifyEncryptionBinding(directory, key, binding) {
	if (binding === void 0) {
		if (key !== void 0) throw new StoreEncryptionError(`store is already open without encryption: directory=${directory}`);
		return;
	}
	if (key === void 0) throw new StoreEncryptionError(`store encryption key is required: directory=${directory}`);
	validateEncryptionKey(key);
	if (binding.size !== 29) throw new StoreEncryptionError(`${BINDING_ERROR}: directory=${directory}`);
	const bytes = new Uint8Array(await binding.arrayBuffer());
	let decrypted;
	try {
		decrypted = await decrypt(key, bindingAad(directory), bytes);
	} catch (error) {
		throw new StoreEncryptionError(`${BINDING_ERROR}: directory=${directory}`, { cause: error });
	}
	if (decrypted[0] !== VERSION) throw new StoreEncryptionError(`${BINDING_ERROR}: directory=${directory}`);
}
// src/storage/opfs.ts
/** パスの区切り文字 */
const SEPARATOR = "/";
/** ディレクトリの取り違えを防ぐ、Iceberg カタログ名の記録 */
const ICEBERG_CATALOG_FILE = "iceberg-catalog";
/** 鍵の照合に使う検証値。将来の版も同じ名前にして、未対応の版を平文と誤認しないようにする */
const ENCRYPTION_FILE = "ake-encryption";
/** エラーが、対象の不在を表すかどうかを返す */
function isNotFound(error) {
	return error instanceof DOMException && error.name === "NotFoundError";
}
/** カタログ名の記録があれば照合する。空の記録は途中で中断した初回作成として扱う */
async function icebergCatalogBinding(directory, catalogName) {
	try {
		const binding = await (await directory.getFileHandle(ICEBERG_CATALOG_FILE)).getFile();
		if (binding.size === 0) return;
		const actual = JSON.parse(await binding.text());
		if (typeof actual === "object" && actual !== null && "catalogName" in actual && actual.catalogName === catalogName && "encryption" in actual && actual.encryption === "AES_GCM_V1") return "encrypted";
		if (actual !== catalogName) throw new Error(`store belongs to a different iceberg catalog: expected=${JSON.stringify(catalogName)}, actual=${JSON.stringify(actual)}`);
		return "plain";
	} catch (error) {
		if (isNotFound(error)) return;
		throw error;
	}
}
/** ファイルのハンドルが名前を変える機能を持つかどうかを判定する */
function isMovable(handle) {
	return "move" in handle && typeof handle.move === "function";
}
/**
* 暗号化しない場合にメモリに保持する write の上限 (バイト)
*
* コミットまでは write をまとめるが、大きなローグループを書くときにメモリを保持し続けない
* よう、この量を超えたらストリームへ書き出す。ストリームを閉じるまでファイルには
* 反映されないため、耐久性の境界は変わらない。
*/
const MAX_PENDING_WRITE_BYTES = 1048576;
/** パスを、親ディレクトリの名前の並びとファイル名に分ける */
function splitPath(path) {
	const directories = path.split(SEPARATOR);
	const name = directories.pop();
	if (name === void 0 || name === "") throw new RangeError(`invalid path: expected a file path, actual=${JSON.stringify(path)}`);
	return {
		directories,
		name
	};
}
/**
* ストアのディレクトリの名前を検証する
*
* Web Locks のロックの名前は DOMString であり、OPFS のディレクトリの名前は USVString で
* ある。孤立サロゲートを含む文字列は USVString へ変換すると U+FFFD に置き換わるため、
* 別の文字列が同じディレクトリを指すことがある。ロックの名前とディレクトリの名前が同じ
* 文字列になるよう、既存の validateName で ASCII の英数字・`_`・`-` だけを許可する。
*
* 根拠: Web IDL Standard (Living Standard) の 3.2.10 節 "DOMString" と 3.2.12 節
* "USVString"、File System Standard (Living Standard) の 2.4.3 節
* "The getDirectoryHandle() method" と 2.4.4 節 "The removeEntry() method"。
* どちらも Living Standard であり、将来変更される可能性がある。
*/
function validateDirectory(directory) {
	validateName("directory", directory);
}
/**
* 親ディレクトリの中に、指定した名前のディレクトリが無いかどうかを返す
*
* 不在以外の理由で確かめられなかった場合は、対象が残っているものとして false を返す。
*/
async function directoryIsMissing(parent, name) {
	try {
		await parent.getDirectoryHandle(name);
		return false;
	} catch (error) {
		return isNotFound(error);
	}
}
/**
* 親ディレクトリの中の、指定した名前のディレクトリを再帰的に削除する
*
* 名前がディレクトリであることを確かめてから削除する。removeEntry() は recursive に true を
* 指定してもファイルを削除するため、ストアやパーティションのつもりの名前がファイルだと、
* ファイルを消してしまう。
*
* 再帰的な削除は非原子的であり、NotFoundError が返ってもほかのファイルやディレクトリが
* 残っていることがある。そのため、NotFoundError を受けた場合は実際に対象が消えているかを
* 確かめ、残っていれば失敗を返す。呼び出し側は、次のティックで削除を再試行できる。
*
* 根拠: File System Standard (Living Standard) の 2.4.3 節
* "The getDirectoryHandle() method" と 2.4.4 節 "The removeEntry() method"。2.4.4 節は、
* recursive の削除が非原子的に失敗し得るとしている。Living Standard であり、将来変更される
* 可能性がある。
*/
async function removeDirectory(parent, name) {
	try {
		await parent.getDirectoryHandle(name);
	} catch (error) {
		if (isNotFound(error)) return;
		throw error;
	}
	try {
		await parent.removeEntry(name, { recursive: true });
	} catch (error) {
		if (!isNotFound(error)) throw error;
		if (!await directoryIsMissing(parent, name)) throw error;
	}
}
/** OPFS にファイルを保存するストレージ */
var OpfsStorage = class OpfsStorage {
	#root;
	/** ストアの排他ロックを解放する関数。解放が完了するまで解決しない */
	#releaseLock;
	/** 書き込みのために開いているファイル (キーはパス) */
	#openFiles = /* @__PURE__ */ new Map();
	/** 最初の接続で確定する。鍵なしで接続済みの状態と、未照合の状態を区別する */
	#encryption;
	/** 今回の起動後に暗号化して同期したファイルの物理サイズ。起動時の既存ファイルは list で分かる */
	#encryptedSizes = /* @__PURE__ */ new Map();
	/** FIFO に積まれた、まだ実行していない操作 */
	#queue = [];
	/** FIFO の操作を実行中かどうか */
	#running = false;
	/** 閉じ始めた後の close の完了を待つ Promise。閉じていない間は undefined */
	#closing;
	/** ベンチマーク用: ストリームへ書き出した回数 */
	#streamWriteCalls = 0;
	constructor(root, releaseLock) {
		this.#root = root;
		this.#releaseLock = releaseLock;
	}
	/**
	* OPFS 直下のディレクトリを開く。通常はなければ作り、移行元は既存、移行先は新規に限る。
	* 存在の確認もディレクトリの作成も、同じストアの排他ロックを保持したまま行う。
	*/
	static async open(directory, mode) {
		validateDirectory(directory);
		const releaseLock = await acquireLock(directory);
		if (releaseLock === "unavailable") throw new Error(`store is already open in another worker: directory=${directory}`);
		try {
			const origin = await navigator.storage.getDirectory();
			if (mode === "new" && !await directoryIsMissing(origin, directory)) throw new Error(`store directory already exists: directory=${directory}`);
			const root = await origin.getDirectoryHandle(directory, { create: mode !== "existing" });
			return new OpfsStorage(root, releaseLock);
		} catch (error) {
			await releaseLock();
			throw error;
		}
	}
	/** ディレクトリの排他を保持している間に、起動時や別タブから渡された鍵を照合する */
	bindEncryption(key) {
		return this.#enqueue(() => this.#bindEncryption(key));
	}
	/** FIFO の中でだけ呼ぶ。照合が失敗しても、接続済みのタブが使っている鍵は変えない */
	async #bindEncryption(key, bindingRequired = false) {
		const directory = this.#root.name;
		if (this.#encryption !== void 0) {
			if (bindingRequired && this.#encryption.binding === void 0) throw new StoreEncryptionError(`store encryption binding is missing: directory=${directory}`);
			await verifyEncryptionBinding(directory, key, this.#encryption.binding);
			return;
		}
		let handle;
		try {
			handle = await this.#root.getFileHandle(ENCRYPTION_FILE);
		} catch (error) {
			if (!isNotFound(error)) throw error;
		}
		let binding;
		if (handle !== void 0) {
			binding = await handle.getFile();
			await verifyEncryptionBinding(directory, key, binding);
		} else if (bindingRequired) throw new StoreEncryptionError(`store encryption binding is missing: directory=${directory}`);
		else if (key !== void 0) {
			const entries = [];
			await OpfsStorage.#walk(this.#root, "", entries);
			const existing = entries.find(({ path }) => path.endsWith(".parquet"));
			if (existing !== void 0) throw new StoreEncryptionError(`cannot enable encryption on a store with existing segments: directory=${directory}, path=${existing.path}`);
			binding = await createEncryptionBinding(directory, key);
			await this.#saveEncryptionBinding(binding);
		}
		this.#encryption = {
			key,
			binding
		};
	}
	/**
	* 検証値を一時ファイルへ書いてから確定させる
	*
	* 確定名で書きかけが残ると、壊れた検証値は上書きされず、ストアを開けなくなる。
	* そのため書きかけは確定名で読ませず、失敗したときは一時ファイルも残さないようにする。
	*/
	async #saveEncryptionBinding(binding) {
		const handle = await this.#root.getFileHandle(`${ENCRYPTION_FILE}.tmp`, { create: true });
		try {
			if (!isMovable(handle)) throw new Error("FileSystemFileHandle.move is not supported in this browser");
			const stream = await handle.createWritable();
			try {
				await stream.write(binding);
				await stream.close();
			} catch (error) {
				await stream.abort().catch(() => {});
				throw error;
			}
			await handle.move(this.#root, ENCRYPTION_FILE);
		} catch (error) {
			await this.#root.removeEntry(`${ENCRYPTION_FILE}.tmp`).catch(() => {});
			throw error;
		}
	}
	/** ディレクトリの排他を保持している間にカタログ名と鍵を照合し、両方の確認後に記録する */
	bindIcebergCatalog(catalogName, key) {
		return this.#enqueue(async () => {
			const mode = await icebergCatalogBinding(this.#root, catalogName);
			await this.#bindEncryption(key, mode === "encrypted");
			if (mode === void 0 || mode === "plain" && key !== void 0) {
				const binding = key === void 0 ? catalogName : {
					catalogName,
					encryption: "AES_GCM_V1"
				};
				const stream = await (await this.#root.getFileHandle(ICEBERG_CATALOG_FILE, { create: true })).createWritable();
				try {
					await stream.write(JSON.stringify(binding));
					await stream.close();
				} catch (error) {
					await stream.abort().catch(() => {});
					throw error;
				}
			}
		});
	}
	/** 移行元のカタログ名と鍵を照合する。空のストアでも、記録や検証値を新しく作らない */
	verifyIcebergCatalog(catalogName, key) {
		return this.#enqueue(async () => {
			const mode = await icebergCatalogBinding(this.#root, catalogName);
			if (mode === void 0) throw new Error("store iceberg catalog binding is missing");
			if (mode === "plain" && key !== void 0) throw new StoreEncryptionError(`store is not encrypted: catalog=${catalogName}`);
			await this.#bindEncryption(key, mode === "encrypted");
		});
	}
	/**
	* OPFS の直下にあるストアのディレクトリを、中身ごと削除する
	*
	* ストアを開いているワーカーやエンジンがある場合は削除せずにリジェクトする。名前が
	* ディレクトリでない場合も削除せずにリジェクトする。削除の間はストアの排他ロックを
	* 保持し、ロックが実際に解放されるまで解決しない。削除の後に同じストアを開こうとする
	* ワーカーが、削除の途中のディレクトリを開かないようにするためである。
	*/
	static async destroy(directory, catalogName) {
		validateDirectory(directory);
		const releaseLock = await acquireLock(directory);
		if (releaseLock === "unavailable") throw new Error(`store is already open in another worker: directory=${directory}`);
		try {
			const origin = await navigator.storage.getDirectory();
			if (catalogName !== void 0) try {
				await icebergCatalogBinding(await origin.getDirectoryHandle(directory), catalogName);
			} catch (error) {
				if (!isNotFound(error)) throw error;
			}
			await removeDirectory(origin, directory);
		} finally {
			await releaseLock();
		}
	}
	/** ベンチマーク用: ストリームへ書き出した回数 */
	get streamWriteCalls() {
		return this.#streamWriteCalls;
	}
	/** エンジンが平文のサイズで記録したセグメントだけ、公開時に物理サイズへ補正する */
	encryptedSize(path) {
		return this.#encryptedSizes.get(path);
	}
	list() {
		return this.#enqueue(async () => {
			const entries = [];
			await OpfsStorage.#walk(this.#root, "", entries);
			return entries;
		});
	}
	create(path) {
		return this.#enqueue(async () => {
			if (this.#encryption === void 0) await this.#bindEncryption();
			const { directories, name } = splitPath(path);
			const directory = await this.#directory(directories, true);
			const handle = await directory.getFileHandle(name, { create: true });
			const existing = this.#openFiles.get(path);
			if (existing?.stream !== void 0) await existing.stream.abort();
			this.#openFiles.delete(path);
			const stream = await handle.createWritable({ keepExistingData: false });
			const key = this.#encryption?.key;
			this.#openFiles.set(path, {
				directory,
				handle,
				stream,
				pending: [],
				pendingBytes: 0,
				encryptor: key === void 0 ? void 0 : new ParquetEncryptor(key),
				encryptedBytes: 0
			});
		});
	}
	write(path, offset, bytes) {
		return this.#enqueue(async () => {
			const file = this.#openFiles.get(path);
			if (file?.stream === void 0) throw new Error(`file is not open for writing: path=${path}`);
			const { buffer } = bytes;
			if (!(buffer instanceof ArrayBuffer)) throw new TypeError(`bytes must not be backed by a shared buffer: path=${path}`);
			const view = new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength);
			if (file.encryptor !== void 0) {
				if (offset !== file.encryptor.plaintextBytes) throw new RangeError(`encrypted segment must be written sequentially: path=${path}, expected=${file.encryptor.plaintextBytes}, actual=${offset}`);
				await this.#writeEncrypted(file, await file.encryptor.push(view));
				return;
			}
			file.pending.push({
				offset,
				bytes: view
			});
			file.pendingBytes += bytes.byteLength;
			if (file.pendingBytes >= MAX_PENDING_WRITE_BYTES) await this.#flush(file);
		});
	}
	sync(path) {
		return this.#enqueue(async () => {
			const file = this.#openFiles.get(path);
			if (file?.stream === void 0) throw new Error(`file is not open for writing: path=${path}`);
			const { stream } = file;
			let encryptedSize;
			if (file.encryptor === void 0) await this.#flush(file);
			else {
				const { chunks, size } = await file.encryptor.finish();
				await this.#writeEncrypted(file, chunks);
				if (size !== file.encryptedBytes) throw new Error(`encrypted segment size mismatch: path=${path}, expected=${size}, actual=${file.encryptedBytes}`);
				encryptedSize = BigInt(size);
			}
			await stream.close();
			file.stream = void 0;
			if (encryptedSize !== void 0) this.#encryptedSizes.set(path, encryptedSize);
		});
	}
	/** 暗号化したバイト列を、書き出し済みの位置の続きへ書き込む */
	async #writeEncrypted(file, chunks) {
		const { stream } = file;
		if (stream === void 0) throw new Error("file is not open for writing");
		for (const chunk of chunks) {
			this.#streamWriteCalls += 1;
			await stream.write({
				type: "write",
				position: file.encryptedBytes,
				data: chunk
			});
			file.encryptedBytes += chunk.byteLength;
		}
	}
	rename(from, to) {
		return this.#enqueue(async () => {
			const file = this.#openFiles.get(from);
			if (file === void 0) throw new Error(`file is not open: path=${from}`);
			if (file.stream !== void 0) throw new Error(`file is not synced: path=${from}`);
			const source = splitPath(from);
			const target = splitPath(to);
			if (source.directories.join(SEPARATOR) !== target.directories.join(SEPARATOR)) throw new RangeError(`rename across directories is not supported: from=${from}, to=${to}`);
			if (this.#openFiles.has(to)) throw new Error(`rename target is open: path=${to}`);
			if (!isMovable(file.handle)) throw new Error("FileSystemFileHandle.move is not supported in this browser");
			await file.handle.move(file.directory, target.name);
			this.#openFiles.delete(from);
			const size = this.#encryptedSizes.get(from);
			if (size !== void 0) {
				this.#encryptedSizes.delete(from);
				this.#encryptedSizes.set(to, size);
			}
		});
	}
	/**
	* パスが指すファイルを File として返す
	*
	* 既定では暗号文もそのまま返す。復号を求められた場合だけ、暗号化したセグメント全体を
	* メモリへ読み込み、復号した File を作る。確定済みのセグメントに対してだけ呼ばれる。
	* OPFS の File は呼び出した時点の状態を表し、ファイルが削除されると読めなくなることがある。
	*
	* 根拠: File System Standard (Living Standard) の 2.3.1 節 "The getFile() method"。
	* Living Standard であり、将来変更される可能性がある。
	*/
	getFile(path, decrypt = false) {
		return this.#enqueue(async () => {
			const file = await this.#fileOf(path);
			const key = this.#encryption?.key;
			if (!decrypt || key === void 0) return file;
			const bytes = await decryptParquet(file, key);
			return new File([bytes], file.name, {
				type: file.type,
				lastModified: file.lastModified
			});
		});
	}
	read(path) {
		return this.#enqueue(async () => {
			const file = await this.#fileOf(path);
			const key = this.#encryption?.key;
			return key === void 0 ? new Uint8Array(await file.arrayBuffer()) : decryptParquet(file, key);
		});
	}
	delete(path) {
		return this.#enqueue(async () => {
			const file = this.#openFiles.get(path);
			if (file?.stream !== void 0) await file.stream.abort();
			this.#openFiles.delete(path);
			const { directories, name } = splitPath(path);
			try {
				await (await this.#directory(directories, false)).removeEntry(name);
			} catch (error) {
				if (!isNotFound(error)) throw error;
			}
			this.#encryptedSizes.delete(path);
		});
	}
	/** 確定済みのファイルを消した後、空になったパーティションだけを掃除する */
	pruneEmptySegmentPartition(path) {
		return this.#enqueue(async () => {
			const { directories } = splitPath(path);
			const name = directories.pop();
			if (directories.length !== 3 || directories[2] !== "p" || name === void 0 || !isPartitionDirectoryName(name)) return;
			try {
				await (await this.#directory(directories, false)).removeEntry(name);
			} catch {}
		});
	}
	deleteDirectory(path) {
		return this.#enqueue(async () => {
			const directories = path.split(SEPARATOR);
			const name = directories.pop();
			if (name === void 0 || name === "") throw new RangeError(`invalid path: expected a directory path, actual=${JSON.stringify(path)}`);
			const prefix = `${path}${SEPARATOR}`;
			for (const [openPath, file] of this.#openFiles) if (openPath.startsWith(prefix)) {
				if (file.stream !== void 0) await file.stream.abort();
				this.#openFiles.delete(openPath);
			}
			let directory;
			try {
				directory = await this.#directory(directories, false);
			} catch (error) {
				if (!isNotFound(error)) throw error;
			}
			if (directory !== void 0) await removeDirectory(directory, name);
			for (const encryptedPath of this.#encryptedSizes.keys()) if (encryptedPath.startsWith(prefix)) this.#encryptedSizes.delete(encryptedPath);
		});
	}
	/**
	* 開いているファイルをすべて閉じ、ストアの排他ロックを解放する
	*
	* 閉じ始めた後に再度呼び出した場合は、同じ Promise を返す。閉じ始めた後に他の操作を
	* 呼び出すとリジェクトする。受理済みの操作がすべて終わってから、ストリームの abort と
	* 排他ロックの解放を行う。すべての abort の結果を待ち、失敗があればロックを解放した後に
	* リジェクトする。ファイルが残っている場合は、次に開いたときに復旧の対象になる。
	*/
	close() {
		const closing = this.#closing;
		if (closing !== void 0) return closing;
		const { promise, resolve, reject } = Promise.withResolvers();
		this.#closing = promise;
		this.#finishClose(resolve, reject);
		return promise;
	}
	/** 受理済みの操作がすべて終わってから、ストリームを捨てて排他を解放する */
	async #finishClose(resolve, reject) {
		try {
			await this.#enqueueAccepted(async () => {
				const results = await Promise.allSettled([...this.#openFiles.values()].map(async (file) => {
					await file.stream?.abort();
				}));
				this.#openFiles.clear();
				this.#encryption = void 0;
				this.#encryptedSizes.clear();
				const failure = results.find((result) => result.status === "rejected");
				await this.#releaseLock();
				if (failure !== void 0) throw failure.reason instanceof Error ? failure.reason : new Error(String(failure.reason));
			});
			resolve();
		} catch (error) {
			reject(error instanceof Error ? error : new Error(String(error)));
		}
	}
	/**
	* 操作を FIFO に積み、その操作の完了を待つ
	*
	* 閉じ始めている場合は、積まずにリジェクトする。
	*/
	#enqueue(operation) {
		if (this.#closing !== void 0) return Promise.reject(/* @__PURE__ */ new Error("storage is closed"));
		return this.#enqueueAccepted(operation);
	}
	/**
	* 受理済みの操作を FIFO に積み、その操作の完了を待つ
	*
	* 実行中の操作がない場合は、ほかの操作の完了を待たずに開始する。先行する操作が失敗しても、
	* 後続の操作は実行する。
	*/
	#enqueueAccepted(operation) {
		const { promise, resolve, reject } = Promise.withResolvers();
		this.#queue.push(async () => {
			try {
				resolve(await operation());
			} catch (error) {
				reject(error instanceof Error ? error : new Error(String(error)));
			}
		});
		if (!this.#running) this.#drain();
		return promise;
	}
	/** FIFO の先頭から操作を 1 つずつ実行する */
	async #drain() {
		this.#running = true;
		try {
			for (;;) {
				const task = this.#queue.shift();
				if (task === void 0) break;
				try {
					await task();
				} catch {}
			}
		} finally {
			this.#running = false;
		}
	}
	/**
	* パスが指すファイルを返す
	*
	* FIFO の中でだけ呼ぶ。同期していないファイルは、ストリームを閉じるまで書き込んだ内容が
	* ファイルへ反映されないため、古い内容を返さずにリジェクトする。
	*/
	async #fileOf(path) {
		if (this.#openFiles.get(path)?.stream !== void 0) throw new Error(`file is not synced: path=${path}`);
		const { directories, name } = splitPath(path);
		return (await (await this.#directory(directories, false)).getFileHandle(name)).getFile();
	}
	/**
	* バッファしている write をストリームへ書き出す
	*
	* 連続した位置の write は 1 つのバイト列にまとめ、`FileSystemWritableFileStream.write`
	* の呼び出し回数を減らす。書き込みに失敗した場合はリジェクトし、コミットは完了しない。
	*/
	async #flush(file) {
		const { stream } = file;
		if (stream === void 0) throw new Error("file is not open for writing");
		if (file.pending.length === 0) return;
		const { pending } = file;
		file.pending = [];
		file.pendingBytes = 0;
		let index = 0;
		while (index < pending.length) {
			const first = pending[index];
			if (first === void 0) break;
			const start = first.offset;
			const chunks = [first.bytes];
			let end = start + first.bytes.length;
			index += 1;
			while (index < pending.length) {
				const next = pending[index];
				if (next === void 0 || next.offset !== end) break;
				chunks.push(next.bytes);
				end += next.bytes.length;
				index += 1;
			}
			let data = chunks[0];
			if (data === void 0) throw new Error("write chunk is empty");
			if (chunks.length > 1) {
				const combined = new Uint8Array(end - start);
				let offset = 0;
				for (const chunk of chunks) {
					combined.set(chunk, offset);
					offset += chunk.length;
				}
				data = combined;
			}
			this.#streamWriteCalls += 1;
			await stream.write({
				type: "write",
				position: start,
				data
			});
		}
	}
	/** ディレクトリの中のファイルを再帰的に列挙する */
	static async #walk(directory, prefix, entries) {
		for await (const [name, handle] of directory.entries()) {
			const path = `${prefix}${name}`;
			if (handle.kind === "directory") await OpfsStorage.#walk(handle, `${path}${SEPARATOR}`, entries);
			else {
				const file = await handle.getFile();
				entries.push({
					path,
					size: file.size
				});
			}
		}
	}
	/** ルートからディレクトリの名前の並びをたどり、そのディレクトリを返す */
	async #directory(names, create) {
		let directory = this.#root;
		for (const name of names) directory = await directory.getDirectoryHandle(name, { create });
		return directory;
	}
};
// src/worker.ts?worker&url
var worker_default = new URL("worker.js", import.meta.url).href;
// src/store_worker.ts
/** 同じストアを開くタブは、同じワーカーと接続する */
function connectStoreWorker(directory) {
	// TraderMonty Lab patch: a classic (non-module) SharedWorker, because module SharedWorkers never start in some embedded WebKit views
	if (globalThis.__akeWorkerMode === "dedicated") {
		// one worker per tab: Web Locks hang inside SharedWorkers in some embedded WebKit views
		const w = new Worker(new URL("worker-dedicated.js", import.meta.url).href);
		(globalThis.__akeWorkers ||= []).push(w);
		const ch = new MessageChannel();
		w.postMessage({ __akeConnect: true }, [ch.port2]);
		return { port: ch.port1, addEventListener: (type, fn) => w.addEventListener(type, fn) };
	}
	return new SharedWorker(new URL("worker-classic.js", import.meta.url).href, {
		name: `ake:19c:${directory}`
	});
}
/**
* このタブだけが知っている名前のロックを取得し、解放する関数を返す
*
* タブが閉じるとブラウザがロックを解放する。ワーカーはこのロックを要求して、取得できた
* ときにタブがいなくなったことを知る。根拠は Web Locks API §2.4 と §3.2。
* Working Draft であり、将来変更される可能性がある。
*/
function holdClientLock(name) {
	const { promise: held, resolve: resolveHeld, reject: rejectHeld } = Promise.withResolvers();
	const request = async () => {
		try {
			await navigator.locks.request(name, async () => {
				const { promise: released, resolve: release } = Promise.withResolvers();
				resolveHeld(release);
				await released;
			});
		} catch (error) {
			rejectHeld(error);
		}
	};
	request();
	return held;
}
// src/strings.ts
/** UTF-16 の 1 コード単位を UTF-8 にしたときの最大のバイト数 */
const UTF8_MAX_BYTES_PER_UNIT = 3;
/** 文字列を UTF-8 に変換するためのエンコーダー */
const ENCODER = new TextEncoder();
/** 文字列の値を UTF-8 にするときの作業領域 */
let scratch = /* @__PURE__ */ new Uint8Array(0);
/** 文字列の並びを、連結した UTF-8 のバイト列と値ごとの長さにする */
function encodeStrings(values) {
	const joined = values.join("");
	const data = ENCODER.encode(joined);
	const lengths = new Uint32Array(values.length);
	if (data.length === joined.length) {
		for (const [index, value] of values.entries()) lengths[index] = value.length;
		return {
			data,
			lengths
		};
	}
	for (const [index, value] of values.entries()) {
		const capacity = value.length * UTF8_MAX_BYTES_PER_UNIT;
		if (scratch.length < capacity) scratch = new Uint8Array(capacity);
		const { written } = ENCODER.encodeInto(value, scratch);
		lengths[index] = written;
	}
	return {
		data,
		lengths
	};
}
// src/table.ts
/**
* テーブル
*
* `store.openTable()` で取得する。追加した行はコミットするまで永続化されない。
*/
var Table = class {
	/** テーブルの名前 */
	name;
	#fields;
	#defaults;
	#buffer;
	#send;
	#batchRows;
	#ensureOpen;
	/** @internal テーブルの登録時に呼び出す */
	constructor(name, fields, defaults, batchRows, send, ensureOpen) {
		this.name = name;
		this.#fields = fields;
		this.#defaults = defaults;
		this.#buffer = new RowBuffer(fields, new Map(Object.entries(defaults)));
		this.#batchRows = batchRows;
		this.#send = send;
		this.#ensureOpen = ensureOpen;
	}
	/**
	* 行を 1 つ追加する
	*
	* 行はいったんメインスレッドに溜め、一定の行数または時間ごとにまとめてワーカーへ送る。
	* 値がスキーマに合わない場合は例外を投げ、その行は追加しない。
	* 行はプレーンオブジェクトとし、自身の列挙可能なプロパティだけを読む。プロトタイプ上の
	* プロパティと、列挙できないプロパティは読まない。スキーマにないプロパティは無視する。
	* 値の検証はカラムの並び順ではなく、プロパティのキーの順に行う。その後に、スキーマの
	* 並び順で、足りない NULL を許容しないカラムを検証する。
	* NULL を許容するカラムは、プロパティごと省略すると NULL になる。
	*
	* INT64 のカラムには bigint を渡す。number からの暗黙の変換は行わない。
	*/
	append(row) {
		this.#ensureOpen();
		this.#buffer.append(row);
		if (this.#buffer.rowCount >= this.#batchRows()) this.flush();
	}
	/**
	* カラム単位の値の並びとして、複数の行をまとめて追加する
	*
	* 高頻度の観測データ向けである。渡した配列はコピーするため、呼び出した後に
	* 書き換えても追加した内容には影響しない。
	* 行数が揃っていない場合や、値の並びがスキーマに合わない場合は例外を投げる。
	*/
	appendBatch(batch) {
		this.#ensureOpen();
		const { rowCount, columns } = columnsFromBatch(this.#fields, batch, new Map(Object.entries(this.#defaults)));
		if (rowCount === 0) return;
		this.flush();
		this.#send(this.name, rowCount, columns);
	}
	/**
	* メインスレッドに溜まっている行をワーカーへ送る
	*
	* コミットの前には自動で呼ばれるため、通常は呼び出す必要はない。
	*/
	flush() {
		this.#ensureOpen();
		const { rowCount } = this.#buffer;
		if (rowCount === 0) return;
		this.#send(this.name, rowCount, this.#buffer.take());
	}
};
// src/store.ts
/** メインスレッドで UTF-8 にした文字列カラムを作る */
function encodeStringColumn(column) {
	const { data, lengths } = encodeStrings(column.values);
	if (column.validity === void 0) return {
		type: "encoded-string",
		data,
		lengths
	};
	return {
		type: "encoded-string",
		data,
		lengths,
		validity: column.validity
	};
}
/**
* ワーカーから受け取ったセグメントの、パーティションを識別する名前を返す
*
* 保存パスのパーティションのディレクトリ名をそのまま使う。時間 transform は開始時刻、
* 値 transform は transform の結果の表現であり、複数フィールドではそれらを `.` で結合した
* 名前である。値そのものを ID に使わないため、`/` などを含む値でも衝突しない。
*/
function segmentPartitionKey(segment) {
	return segment.partitionName;
}
/** セグメントが時間 transform のコンポーネントを持つパーティションに属するかを返す */
function isTimePartitionSegment(segment) {
	return segment.partitionIsTime;
}
/** worker へ送るカラムの、所有権ごと渡せるバッファを集める */
function transferablesOfWire(columns) {
	const buffers = [];
	for (const column of columns) if (column.type === "encoded-string") {
		buffers.push(column.data.buffer, column.lengths.buffer);
		if (column.validity !== void 0) buffers.push(column.validity.buffer);
	} else buffers.push(...transferablesOf([column]));
	return buffers;
}
/** 既に開いているストアとリテンションが違うことを示すエラー名 */
const RETENTION_CONFLICT_ERROR_NAME = "StoreRetentionConflictError";
/**
* 既に開いているストアと、リテンションの期間が違うことを示すエラーを作る
*
* 2 つ目のタブが、先に開いたエンジンと違う値を明示した場合に使う。
*/
function retentionConflictError(message) {
	const error = new Error(message);
	error.name = RETENTION_CONFLICT_ERROR_NAME;
	return error;
}
/**
* エラーが、既に開いているストアとのリテンションの不一致を表すかどうかを返す
*/
function isStoreRetentionConflictError(error) {
	return error instanceof Error && error.name === RETENTION_CONFLICT_ERROR_NAME;
}
/** 共有しているエンジンの登録を広げられないことを示すエラー名 */
const SCHEMA_MISMATCH_ERROR_NAME = "StoreSchemaMismatchError";
/**
* 共有しているエンジンの既存の登録を、送ったスキーマで広げられないことを示すエラーを作る
*
* ワーカーは、共有しているエンジンの既存の登録と同じテーブル種別で、末尾へのカラム追加
* 以外の違いがある場合と、末尾へのカラム追加で NULL を許容しないカラムに既定値が無い
* 場合に、エンジンを変更せずにこのコードで拒否する。高レベル API は、これをカタログとの
* スキーマの不一致と同じエラーに変換する。
*/
function schemaMismatchError(message) {
	const error = new Error(message);
	error.name = SCHEMA_MISMATCH_ERROR_NAME;
	return error;
}
/**
* エラーが、共有しているエンジンの登録を広げられなかったことを表すかどうかを返す
*/
function isStoreSchemaMismatchError(error) {
	return error instanceof Error && error.name === SCHEMA_MISMATCH_ERROR_NAME;
}
/** 共有しているエンジンの partition spec と登録しようとしている指定が違うことを示すエラー名 */
const PARTITION_SPEC_MISMATCH_ERROR_NAME = "StorePartitionSpecMismatchError";
/**
* 共有しているエンジンの既存の登録と、送った partition spec が違うことを示すエラーを作る
*
* ワーカーは、同じテーブル種別で partition spec だけが違う場合に、エンジンを変更せずに
* このコードで拒否する。高レベル API は、これをカタログとの partition spec の不一致と
* 同じエラーに変換する。
*/
function partitionSpecMismatchError(message) {
	const error = new Error(message);
	error.name = PARTITION_SPEC_MISMATCH_ERROR_NAME;
	return error;
}
/**
* エラーが、共有しているエンジンの partition spec と違うことを表すかどうかを返す
*/
function isStorePartitionSpecMismatchError(error) {
	return error instanceof Error && error.name === PARTITION_SPEC_MISMATCH_ERROR_NAME;
}
/** 同じ名前を、別の種別のテーブルとして登録しようとしたことを示すエラー名 */
const TABLE_KIND_MISMATCH_ERROR_NAME = "StoreTableKindMismatchError";
/**
* 同じ名前を、スカラーカラムのテーブルと JSON テーブルの別の種別で登録しようとした
* ことを示すエラーを作る
*
* このタブがすでに取得しているテーブルと種別が違う場合と、共有しているエンジンに別の
* 種別の登録がある場合に使う。高レベル API は、カタログの metadata.json から判定した
* 種別との不一致も、これを変換した同じエラーにする。
*/
function tableKindMismatchError(name) {
	return storeTableKindMismatchError(`table kind does not match the existing table: name=${name}`);
}
/** 種別の不一致を示すエラーを、ワーカーが返したメッセージから作る */
function storeTableKindMismatchError(message) {
	const error = new Error(message);
	error.name = TABLE_KIND_MISMATCH_ERROR_NAME;
	return error;
}
/**
* エラーが、同じ名前を別の種別のテーブルとして登録しようとしたことを表すかどうかを返す
*/
function isStoreTableKindMismatchError(error) {
	return error instanceof Error && error.name === TABLE_KIND_MISMATCH_ERROR_NAME;
}
/** 非公開の実装を、このモジュール内の試験用入口から呼ぶ */
let openStoreWithOptions;
/** 配布エントリには含めない。リポジトリ内の結合試験でだけ設定を変更する */
function openConfiguredStore(options, internal = {}) {
	return openStoreWithOptions(options, internal);
}
/** ストアごとのテスト専用の内部操作。Iceberg のストアも登録する */
const internalOperationsOf = /* @__PURE__ */ new WeakMap();
/**
* テスト専用の内部操作を返す
*
* 配布エントリには含めない。E2E テストで、実時間を待たずに時間を進めるためにだけ使う。
*/
function storeInternalOperations(store) {
	const operations = internalOperationsOf.get(store);
	if (operations === void 0) throw new Error("store has no internal operations");
	return operations;
}
/**
* テスト専用の内部操作を登録する
*
* 配布エントリには含めない。Iceberg のストアのように、別のストアを包むクラスが、包んだ
* ストアの内部操作をそのまま使えるようにするためにだけ使う。
*/
function registerStoreInternalOperations(store, operations) {
	internalOperationsOf.set(store, operations);
}
const KIBIBYTE = 1024;
const MEBIBYTE$1 = KIBIBYTE * KIBIBYTE;
const SECOND_MS = 1e3;
/** テーブルが 1 つだけのときに、行をまとめて送る行数 */
const SINGLE_TABLE_BATCH_ROWS = 4096;
/** タブが開いている間だけ保持する、ロックの名前の接頭辞 */
const CLIENT_LOCK_PREFIX = "ake-client:";
/** 旧版の設定の移行先を返す */
function migrationOf(key) {
	if (key === "retentionMaxAgeMs") return "use the retention option: retention.maxAgeMs";
	if (key === "partitionMs") return "use the per-table partition option: partition";
	if (key === "session") return "the session option was removed";
	return "use @shiguredo/ake/api";
}
/**
* カラム定義の並びが同じかどうかを返す
*
* `tableDefinitionOf` はカラム定義と現在の partition spec をまとめた文字列を返すため、
* 定義が変わった理由がスキーマの変更なのか partition spec の変更なのかは分からない。
* `Table` を作り直す必要があるのはスキーマが変わった場合だけである。
*/
function isSameFieldDefinitions$1(left, right) {
	return left.length === right.length && left.every((field, index) => {
		const other = right[index];
		return other !== void 0 && field.name === other.name && field.type === other.type && field.nullable === other.nullable;
	});
}
/**
* ストア
*
* 追記専用のテーブルの集まりである。データは OPFS 上の Parquet ファイルとして保存する。
* 同じディレクトリを複数のタブから開くと、すべてのタブが 1 つのエンジンを共有する。
*/
var Store = class Store {
	static {
		openStoreWithOptions = (options, internal) => Store.#open(options, internal);
	}
	#port;
	#releaseClientLock;
	#snapshotLock;
	/** 閉じていない Snapshot が保持している読み取りロックの解放関数 */
	#snapshotReleases = /* @__PURE__ */ new Set();
	#batchRows;
	#batchRowsFixed;
	#tables = /* @__PURE__ */ new Map();
	/** カタログから取り込んだ定義に合わせ直したが、Table が古い定義のままのテーブル */
	#staleTables = /* @__PURE__ */ new Set();
	#pending = /* @__PURE__ */ new Map();
	#flushTimer;
	#nextRequestId = 0;
	#droppedRows = 0;
	#closed = false;
	#closing;
	#retention;
	/** 行を保存できずに捨てたときに呼ばれる関数 */
	onDropped;
	/** ストレージの I/O に失敗したときに呼ばれる関数 */
	onStorageError;
	/** 期限切れのデータをドロップしたときに呼ばれる関数 */
	onRetentionDrop;
	/** 期限切れデータのドロップに失敗したときに呼ばれる関数 */
	onRetentionDropFailed;
	#startupExpiryCandidates = {
		partitions: 0,
		segments: 0,
		bytes: 0n
	};
	constructor(worker, releaseClientLock, internal, snapshotLock) {
		this.#port = worker.port;
		this.#releaseClientLock = releaseClientLock;
		this.#snapshotLock = snapshotLock;
		this.#batchRows = { rows: internal.batchRows ?? KIBIBYTE };
		this.#batchRowsFixed = internal.batchRows !== void 0;
		worker.port.addEventListener("message", (event) => {
			this.#handleResponse(event.data);
		});
		worker.port.addEventListener("messageerror", () => {
			this.#terminate(/* @__PURE__ */ new Error("worker response could not be deserialized"));
		});
		worker.port.start();
		worker.addEventListener("error", (event) => {
			this.#terminate(/* @__PURE__ */ new Error(`worker failed: ${event.message}`));
		});
		this.#flushTimer = setInterval(() => {
			this.#flushTables();
		}, internal.batchIntervalMs ?? SECOND_MS / 4);
	}
	/**
	* ストアを開く
	*
	* 同じディレクトリを開いているタブがなければ、ワーカーの中でエンジンを起動し、異常終了で
	* 残った不完全なセグメントを片付けてから解決する。すでに開いているタブがあれば、
	* そのエンジンを共有する。起動済みのエンジンと異なるリテンションを明示するとリジェクトする。
	*
	* ブラウザにストレージの永続化も要求する。認められなくても、ストアは開ける。
	*/
	static open(options) {
		return Store.#open(options, {});
	}
	/** ストアを検証し、ワーカーとの接続を開始する */
	static async #open(options, internal) {
		const { directory, retention: requestedRetention } = options;
		validateName("directory", directory);
		for (const key of [
			"initialClock",
			"initialWallMs",
			"maxWallJumpMs",
			"retentionMaxAgeMs",
			"partitionMs",
			"persist",
			"session",
			"compression",
			"statistics",
			"rowGroupTargetBytes",
			"rowGroupIntervalMs",
			"segmentMaxBytes",
			"segmentIntervalMs",
			"maxPendingIoBytes",
			"compactionMinSegments",
			"tickIntervalMs",
			"batchRows",
			"batchIntervalMs"
		]) if (key in options) throw new TypeError(`unknown store option: name=${key}, ${migrationOf(key)}`);
		const retention = normalizeRetention(requestedRetention);
		if (internal.persist ?? true) await requestPersistence();
		const clientLock = `${CLIENT_LOCK_PREFIX}${crypto.randomUUID()}`;
		const releaseClientLock = await holdClientLock(clientLock);
		let store;
		try {
			const worker = connectStoreWorker(directory);
			store = new Store(worker, releaseClientLock, internal, snapshotLockName(directory));
			const opened = await store.#request({
				type: "open",
				protocolVersion: 19,
				directory,
				keepSupersededSegments: internal.keepSupersededSegments ?? false,
				icebergSettings: internal.icebergSettings,
				icebergCatalogName: internal.icebergCatalogName,
				encryption: internal.encryption,
				wasmUrl: new URL(ake_wasm_bg_default, import.meta.url).href,
				tickIntervalMs: internal.tickIntervalMs ?? SECOND_MS,
				initialWallOffsetMs: internal.initialWallOffsetMs ?? 0,
				clientLock,
				retention: requestedRetention === void 0 ? void 0 : retention ?? false,
				options: {
					rowGroupTargetBytes: internal.rowGroupTargetBytes ?? 256 * KIBIBYTE,
					rowGroupIntervalMs: internal.rowGroupIntervalMs ?? 5 * SECOND_MS,
					segmentMaxBytes: internal.segmentMaxBytes ?? 32 * MEBIBYTE$1,
					segmentIntervalMs: internal.segmentIntervalMs ?? 5 * SECOND_MS,
					maxPendingIoBytes: internal.maxPendingIoBytes ?? 16 * MEBIBYTE$1,
					compactionMinSegments: internal.compactionMinSegments ?? 12,
					compression: internal.compression ?? "zstd",
					statistics: internal.statistics ?? true
				}
			});
			if (opened?.kind !== "opened" || opened.protocolVersion !== 19) throw new Error("incompatible store worker: reload the application with matching assets");
			const openedStore = store;
			openedStore.#startupExpiryCandidates = Object.freeze(opened.startupExpiryCandidates);
			internalOperationsOf.set(openedStore, { advanceClock: async (ms) => {
				const value = await openedStore.#request({
					type: "advanceClock",
					ms
				});
				if (value.kind !== "done") throw new Error(`unexpected response: expected done, actual=${value.kind}`);
				openedStore.#ensureOpen();
			} });
			if (opened.retention !== void 0) {
				if (opened.retention.tableMaxAgeMs !== void 0) Object.freeze(opened.retention.tableMaxAgeMs);
				store.#retention = Object.freeze(opened.retention);
			}
			store.#ensureOpen();
			return store;
		} catch (error) {
			if (store === void 0) releaseClientLock();
			else store.#terminate();
			throw error;
		}
	}
	/**
	* ストアを破棄する
	*
	* ストアのディレクトリと、その中のすべてのファイルを削除する。ストアを開いている
	* タブやワーカーがある場合は削除せずにリジェクトする。
	*/
	static destroy(directory) {
		return OpfsStorage.destroy(directory);
	}
	/**
	* ストレージが永続化されているかどうかと、容量の見積もりを取得する
	*
	* 値はオリジン全体のものであり、ストアを開いていなくても取得できる。
	*/
	static storageStatus() {
		return readStorageStatus();
	}
	/** 保存できずに捨てた行数の合計 */
	get droppedRows() {
		return this.#droppedRows;
	}
	/**
	* このエンジンの起動時に期限切れに見えたデータの概要
	*
	* パーティションの終了時刻はテーブルの partition spec から決まるため、テーブルを登録する
	* たびに、そのテーブルの分が加わる。起動後のドロップでは更新しない。
	*/
	get startupExpiryCandidates() {
		return this.#startupExpiryCandidates;
	}
	/**
	* エンジンが実際に使っているリテンションの設定
	*
	* 指定していない場合は undefined。2 つ目のタブが指定を省略した場合は、先に開いた
	* タブの値になる。
	*/
	get retention() {
		return this.#retention;
	}
	/**
	* テーブルを取得する
	*
	* テーブルの登録が成功してから解決する。同じエンジンですでに登録されている場合は、
	* カラムの順序とテーブルの種別を含めて定義が一致するときだけ取得できる。
	*/
	async table(name, schema, options = {}) {
		return (await this.tableWithRegistration(name, schema, options)).table;
	}
	/**
	* テーブルを取得し、共有しているエンジンの既存の登録を広げたかどうかを返す
	*
	* `table()` と同じ登録を行う。このタブの登録もカタログのレコードも無い初回の登録でも、
	* 別のタブが同じテーブルを旧スキーマで登録していれば、ワーカーはエンジンのスキーマを
	* 広げ、旧スキーマの未公開セグメントを確定させる。高レベル API は、そのセグメントを
	* commit 時に新しいスキーマで書き直すために、この結果を使う。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	async tableWithRegistration(name, schema, options = {}) {
		this.#ensureOpen();
		validateName("table name", name);
		const fields = fieldsOf(schema);
		const defaults = defaultsOf(fields, options.defaults);
		ensureRewritableDefaults(fields, defaults);
		const history = options.partitions === void 0 ? partitionHistoryOf(options.partition) : normalizePartitionHistory(options.partitions, options.defaultSpecId);
		const currentPartition = currentPartitionOf(history);
		const request = {
			type: "createTable",
			name,
			fields,
			defaults: wireDefaultsOf(fields, defaults),
			partition: currentPartition,
			...options.partitions === void 0 ? {} : {
				partitions: history.specs,
				defaultSpecId: history.currentSpecId
			}
		};
		const definition = tableDefinitionOf(request);
		const existing = this.#tables.get(name);
		if (existing !== void 0) {
			if (existing.type !== "table") throw tableKindMismatchError(name);
			if (existing.definition === definition) {
				if (!this.#staleTables.delete(name)) return {
					table: existing.table,
					extended: false
				};
				const refreshed = new Table(name, fields, defaults, () => this.#batchRows.rows, (...arguments_) => {
					this.#append(...arguments_);
				}, () => {
					this.#ensureOpen();
				});
				this.#replaceTable(name, {
					type: "table",
					definition,
					fields,
					partition: currentPartition,
					table: refreshed
				});
				this.#updateBatchRows();
				return {
					table: refreshed,
					extended: false
				};
			}
			if (!fieldsExtend(existing.fields, fields)) throw tableDefinitionConflict(name);
			const missing = missingDefaultsOf(existing.fields, fields, (column) => hasDefaultValue(defaults, column));
			if (missing.length > 0) throw new RangeError(`default value is required for a non-nullable added column: table=${name}, columns=${missing.join(",")}`);
			existing.table.flush();
			const { extended } = await this.#registerTable(request);
			const table = new Table(name, fields, defaults, () => this.#batchRows.rows, (...arguments_) => {
				this.#append(...arguments_);
			}, () => {
				this.#ensureOpen();
			});
			this.#replaceTable(name, {
				type: "table",
				definition,
				fields,
				partition: currentPartition,
				table
			});
			this.#staleTables.delete(name);
			this.#updateBatchRows();
			return {
				table,
				extended
			};
		}
		const { extended } = await this.#registerTable(request);
		const registered = this.#tables.get(name);
		if (registered?.type === "table" && registered.definition === definition) return {
			table: registered.table,
			extended
		};
		const table = new Table(name, fields, defaults, () => this.#batchRows.rows, (...arguments_) => {
			this.#append(...arguments_);
		}, () => {
			this.#ensureOpen();
		});
		this.#replaceTable(name, {
			type: "table",
			definition,
			fields,
			partition: currentPartition,
			table
		});
		this.#staleTables.delete(name);
		this.#updateBatchRows();
		return {
			table,
			extended
		};
	}
	/**
	* テーブルの登録を、カタログから取り込んだスキーマと partition spec の履歴に合わせ直す
	*
	* エンジンはタブ間で共有される。別のタブがスキーマや spec を変えて公開すると、エンジンと
	* ワーカーの登録は新しいが、このタブの登録は古い。古い定義のままにすると、同じ定義で
	* `table()` を呼び直したときに `tableDefinitionConflict` になる。エンジンとワーカーの
	* 登録はすでに新しいため、ワーカーへは依頼せず、このタブの登録だけを合わせ直す。
	*
	* spec の履歴だけが伸びて現在の spec が変わらない場合、テーブルの定義
	* ([`tableDefinitionOf`]) も変わらないため、登録も `Table` もそのままにする。`Table` を
	* 作り直すと、メインスレッドに溜まっていた未送信の行が `#flushTables` の対象から外れ、
	* 黙って失われる。
	*
	* スキーマが広がった場合は、呼び出し側が渡す既定値で `Table` を作り直す必要がある。
	* ここでは古い `Table` を残し、次の `table()` で作り直す対象として記録する。古い
	* `Table` の未送信の行は、置き換える前に flush する。新しいスキーマと食い違う行は
	* ワーカーが拒否し、`onDropped` で通知される。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	synchronizeTable(name, fields, partitions, defaultSpecId) {
		this.#ensureOpen();
		const existing = this.#tables.get(name);
		if (existing === void 0 || existing.type !== "table") return;
		const partition = partitions[defaultSpecId];
		if (partition === void 0) throw new RangeError(`invalid partition spec id: table=${name}, specId=${defaultSpecId}, history=${partitions.length}`);
		const definition = tableDefinitionOf({
			type: "createTable",
			name,
			fields,
			partition,
			partitions,
			defaultSpecId
		});
		if (definition === existing.definition) return;
		this.#tables.set(name, {
			type: "table",
			definition,
			fields,
			partition,
			table: existing.table
		});
		if (!isSameFieldDefinitions$1(existing.fields, fields)) this.#staleTables.add(name);
	}
	/** テーブルの登録を置き換える。置き換える Table に溜まっている行は、先にワーカーへ送る */
	#replaceTable(name, registered) {
		const existing = this.#tables.get(name);
		if (existing?.type === "table" && existing.table !== registered.table) existing.table.flush();
		this.#tables.set(name, registered);
	}
	/**
	* テーブルの partition spec を変更する
	*
	* 履歴に同じ spec が無ければ末尾へ追加し、あればその spec へ切り替えて、現在の
	* spec の ID を返す。以降の行の追加は現在の spec で行う。開いているセグメントは
	* 先に確定する。既存のデータファイルは、作成時の spec のまま読める。
	*
	* 存在しないテーブルを指定した場合と、パーティションの指定が正しくない場合は例外を
	* 投げる。
	*/
	async alterPartition(name, partition) {
		this.#ensureOpen();
		const existing = this.#tables.get(name);
		if (existing === void 0 || existing.type !== "table") throw new RangeError(`unknown table: name=${name}`);
		const current = normalizePartition(partition);
		validatePartition(current, existing.fields);
		const value = await this.#request({
			type: "alterPartition",
			name,
			partition: current
		});
		if (value.kind !== "alteredPartition") throw new Error(`unexpected response: expected alteredPartition, actual=${value.kind}`);
		this.#ensureOpen();
		this.#tables.set(name, {
			type: "table",
			definition: tableDefinitionOf({
				type: "createTable",
				name,
				fields: existing.fields,
				partition: current
			}),
			fields: existing.fields,
			partition: current,
			table: existing.table
		});
		return value.specId;
	}
	/**
	* テーブルの partition spec の履歴と、現在の spec ID を返す
	*
	* エンジンはタブ間で共有されるため、カタログを更新する側は、spec を変更する前に
	* エンジンの履歴と、自分が記録している履歴を照合する。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	async partitionSpecs(name) {
		this.#ensureOpen();
		const value = await this.#request({
			type: "partitionSpecs",
			name
		});
		if (value.kind !== "partitionSpecs") throw new Error(`unexpected response: expected partitionSpecs, actual=${value.kind}`);
		return {
			specs: value.specs,
			currentSpecId: value.currentSpecId
		};
	}
	/**
	* JSON のテキストを行として取り込むテーブルを取得する
	*
	* JSON のテキスト 1 件が 1 行になる。テキストの全体が VARIANT のカラムに入り、
	* `schema.columns` で指定したキーの値が、型付きのカラムにも入る。
	* `options.partition` には時間 transform だけを指定でき、省略した場合は `hour` になる。
	*
	* テーブルの登録が成功してから解決する。同じエンジンですでに登録されている場合は、
	* カラムの順序とテーブルの種別を含めて定義が一致するときだけ取得できる。
	*/
	async jsonTable(name, schema, options = {}) {
		this.#ensureOpen();
		validateName("table name", name);
		const columns = jsonColumnsOf(schema);
		const shredded = jsonShreddedKeysOf(schema, columns);
		const partition = normalizePartition(options.partition);
		const request = {
			type: "createJsonTable",
			name,
			columns,
			payload: schema.payload,
			shredded,
			partition
		};
		const definition = tableDefinitionOf(request);
		const existing = this.#registeredTable(name, definition, "jsonTable");
		if (existing !== void 0) return existing.table;
		await this.#registerTable(request);
		const registered = this.#registeredTable(name, definition, "jsonTable");
		if (registered !== void 0) return registered.table;
		const table = new JsonTable(name, () => this.#batchRows.rows, (...arguments_) => {
			this.#appendJson(...arguments_);
		}, () => {
			this.#ensureOpen();
		});
		this.#tables.set(name, {
			type: "jsonTable",
			definition,
			table
		});
		this.#updateBatchRows();
		return table;
	}
	#registeredTable(name, definition, kind) {
		const existing = this.#tables.get(name);
		if (existing === void 0) return;
		if (existing.type !== kind) throw tableKindMismatchError(name);
		if (existing.definition !== definition) throw tableDefinitionConflict(name);
		return existing;
	}
	/** ワーカーの登録が成功し、ストアもまだ有効なことを確認する */
	async #registerTable(request) {
		const result = await this.#request(request);
		if (result.kind !== "done") throw new Error(`unexpected response: expected done, actual=${result.kind}`);
		if (result.startupExpiryCandidates !== void 0) this.#startupExpiryCandidates = Object.freeze(result.startupExpiryCandidates);
		this.#ensureOpen();
		return { extended: result.extended === true };
	}
	/**
	* これまでに追加した行をすべて確定済みのセグメントとして公開する
	*
	* 対象の行がすべて一度同期され、公開されると解決する。公開後のドロップは妨げない。
	*/
	async commit() {
		this.#ensureOpen();
		this.#flushTables();
		await this.#request({ type: "commit" });
	}
	/**
	* 小さなセグメントをまとめて書き直す。重なった依頼は同じ処理を待ち、同じ結果を受け取る
	*
	* 同じテーブルにあり、連番が隣り合う確定済みのセグメントを、
	* 1 つのセグメントへ書き直す。まとめられるセグメントがなくなると解決する。
	* 行は失われず、内容も変わらない。書き直したセグメントのファイル名は、まとめた連番の
	* 範囲になる (`000003-000010.parquet`)。
	*
	* 置き換えた元のセグメントは削除される。`snapshot()` を閉じるまでは、その一覧が
	* 保持している読み取りロックにより削除が待たされる。読み終わったら一覧を閉じること。
	* 閉じた後に古い File を読むと失敗する。
	*
	* リテンションで期限切れになった入力はドロップの対象とし、残りをまとめる。I/O の失敗で
	* 処理を続けられない場合はリジェクトする。
	*/
	async compact() {
		this.#ensureOpen();
		const value = await this.#request({ type: "compact" });
		if (value.kind !== "compacted") throw new Error(`unexpected response: expected compacted, actual=${value.kind}`);
		return value.result;
	}
	/**
	* 入力を残したまま、小さなセグメントをまとめて書き直す
	*
	* 出力を確定済みの一覧へ追加し、元のセグメントも一覧に残す。Iceberg のカタログを
	* 切り替えた後で finalize を呼び、元のセグメントを削除する。
	*
	* `lineage` を渡した場合は、渡した来歴を持つセグメントだけを候補にする。行 ID を
	* 引き継ぐ来歴が分からないセグメントは書き直さない。呼び出し側は、書き直してよい
	* セグメントすべての来歴を渡すこと。
	*/
	async rewrite(tables, lineage, minSegments) {
		this.#ensureOpen();
		const value = await this.#request({
			type: "rewrite",
			...tables === void 0 ? {} : { tables },
			...lineage === void 0 ? {} : { lineage },
			...minSegments === void 0 ? {} : { minSegments }
		});
		if (value.kind !== "compacted") throw new Error(`unexpected response: expected compacted, actual=${value.kind}`);
		return value.result;
	}
	/**
	* 指定したセグメントを、指定したスキーマで書き直す
	*
	* スキーマは末尾へのカラム追加でなければならない。元のセグメントは、カタログを
	* 新しいスナップショットへ切り替えた後に finalize で削除する。
	*
	* `lineage` を省略した場合は行リネージを引き継がない。まだカタログへ公開していない
	* セグメントは行 ID を持たないため、書き直すときは省略する。
	*/
	async rewriteSegments(table, paths, fields, defaults, lineage) {
		this.#ensureOpen();
		const value = await this.#request({
			type: "rewriteSegments",
			table,
			paths,
			fields,
			defaults: wireDefaultsOf(fields, defaults),
			...lineage === void 0 ? {} : { lineage }
		});
		if (value.kind !== "compacted") throw new Error(`unexpected response: expected compacted, actual=${value.kind}`);
		return value.result;
	}
	/**
	* rewrite が残した元のセグメントを、確定済みの一覧から外す
	*
	* Iceberg の新しいスナップショットを公開した後で呼ぶ。削除は読み取りリースが
	* 解放されるまで待たされる。
	*/
	async finalize(paths) {
		this.#ensureOpen();
		const value = await this.#request({
			type: "finalize",
			paths
		});
		if (value.kind !== "finalized") throw new Error(`unexpected response: expected finalized, actual=${value.kind}`);
		return value.removed;
	}
	/**
	* 指定したセグメントを確定済みの一覧から外す。ファイルは削除しない
	*
	* 期限切れにした Iceberg のスナップショットのファイルを、次の GC で削除できるようにする。
	*/
	async removeSealed(paths) {
		this.#ensureOpen();
		const value = await this.#request({
			type: "removeSealed",
			paths
		});
		if (value.kind !== "removedSealed") throw new Error(`unexpected response: expected removedSealed, actual=${value.kind}`);
		return value.removed;
	}
	/**
	* メンテナンスで使う時計の値を取得する
	*
	* エンジンを起動したときと同じ起点の時計である。`wallMs` は起点の実時刻、`elapsedMs` は
	* 起点から経過した単調時計のミリ秒である。Iceberg のスナップショットを期限切れにするかの
	* 判定に、エンジンがデータへ付ける時刻と同じ基準を使うために使う。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	async maintenanceClock() {
		this.#ensureOpen();
		const value = await this.#request({ type: "maintenanceClock" });
		if (value.kind !== "maintenanceClock") throw new Error(`unexpected response: expected maintenanceClock, actual=${value.kind}`);
		return value.clock;
	}
	/**
	* 参照されなくなったセグメントを、確定済みの一覧から外して削除する
	*
	* 送信したパスのうち、削除できたものを返す。削除するファイルが存在しない場合は成功と
	* して扱う。読み取り中の一覧がある間は削除せずに空の配列を返すが、一覧から外すのは
	* 読み取り中の一覧があるかどうかによらない。削除できなかったパスは返さないため、
	* 呼び出し側は次の保守で再試行する。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	async reclaimFiles(paths) {
		this.#ensureOpen();
		if (paths.length === 0) return [];
		const value = await this.#request({
			type: "reclaimFiles",
			paths
		});
		if (value.kind !== "reclaimed") throw new Error(`unexpected response: expected reclaimed, actual=${value.kind}`);
		return value.paths;
	}
	/**
	* 確定済みの一覧に属さないファイルを削除する
	*
	* Puffin など、エンジンが管理しないファイルを回収するために使う。読み取り中の
	* 一覧がある場合は削除せず、削除できたパスだけを返す。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	async deleteFiles(paths) {
		this.#ensureOpen();
		if (paths.length === 0) return [];
		const value = await this.#request({
			type: "deleteFiles",
			paths
		});
		if (value.kind !== "reclaimed") throw new Error(`unexpected response: expected reclaimed, actual=${value.kind}`);
		return value.paths;
	}
	/** 確定済みのセグメントの一覧を取得する */
	snapshot(decrypt = false) {
		return this.#snapshot(true, decrypt);
	}
	/**
	* 読み取りリースを取らずに、現在の確定済みセグメントの一覧を取得する
	*
	* @internal カタログの切り替え中に、既に保持している読み取りリースの範囲で使う
	*/
	snapshotWithoutLease() {
		return this.#snapshot(false, false);
	}
	/** 確定済みのセグメントの一覧を取得する。lease が true の場合は読み取りロックを取る */
	async #snapshot(lease, decrypt) {
		this.#ensureOpen();
		const release = lease ? await acquireReadLock(this.#snapshotLock) : void 0;
		if (release !== void 0) this.#snapshotReleases.add(release);
		try {
			const value = await this.#request({ type: "snapshot" });
			this.#ensureOpen();
			if (value.kind !== "snapshot") throw new Error(`unexpected response: expected snapshot, actual=${value.kind}`);
			const paths = /* @__PURE__ */ new Map();
			let closed = false;
			const ensureOpen = () => {
				this.#ensureOpen();
				if (closed) throw new Error("snapshot is closed");
			};
			return {
				segments: value.segments.map((segment) => {
					const partition = segmentPartitionKey(segment);
					const info = {
						id: `${segment.table}/${partition}/${segment.sequence}-${segment.lastSequence}`,
						path: segment.path,
						table: segment.table,
						partitionStartMs: segment.partitionStartMs,
						partitionIsTime: segment.partitionIsTime,
						partitionName: segment.partitionName,
						partitionSpecId: segment.partitionSpecId,
						sequence: segment.sequence,
						lastSequence: segment.lastSequence,
						bytes: segment.bytes,
						rows: segment.rows
					};
					if (segment.partitionIdentity !== void 0) Object.assign(info, { partitionIdentity: segment.partitionIdentity });
					if (segment.partitionStringIdentity !== void 0) Object.assign(info, { partitionStringIdentity: segment.partitionStringIdentity });
					if (segment.partitionBucket !== void 0) Object.assign(info, { partitionBucket: segment.partitionBucket });
					if (segment.partitionVoid !== void 0) Object.assign(info, { partitionVoid: segment.partitionVoid });
					if (segment.partitionNull !== void 0) Object.assign(info, { partitionNull: segment.partitionNull });
					paths.set(info, segment.path);
					return info;
				}),
				getFile: async (segment) => {
					ensureOpen();
					const path = paths.get(segment);
					if (path === void 0) throw new Error(`unknown segment: id=${JSON.stringify(segment.id)}`);
					const reply = await this.#request({
						type: "getFile",
						path,
						decrypt
					});
					ensureOpen();
					if (reply.kind !== "file") throw new Error(`unexpected response: expected file, actual=${reply.kind}`);
					return reply.file;
				},
				close: async () => {
					if (closed) return;
					closed = true;
					paths.clear();
					if (release !== void 0) {
						this.#snapshotReleases.delete(release);
						await release();
					}
				}
			};
		} catch (error) {
			if (release !== void 0) {
				this.#snapshotReleases.delete(release);
				await release();
			}
			throw error;
		}
	}
	/**
	* ストアを閉じる
	*
	* 追加した行のうちコミットしていないものは、保存される保証がない。同じストアを開いている
	* タブがほかになければ、エンジンが止まり、保存されない。
	*/
	close() {
		if (this.#closing !== void 0) return this.#closing;
		if (this.#closed) return Promise.resolve();
		clearInterval(this.#flushTimer);
		this.#closing = this.#close();
		return this.#closing;
	}
	/** ワーカーがこのタブを切り離すまで待つ */
	async #close() {
		const releases = [...this.#snapshotReleases];
		this.#snapshotReleases.clear();
		await Promise.allSettled(releases.map((release) => release()));
		try {
			await this.#request({ type: "close" });
		} finally {
			this.#terminate();
		}
	}
	/** ワーカーとの接続とタイマーを止め、以降の操作を受け付けないようにする */
	#terminate(error = /* @__PURE__ */ new Error("store is closed")) {
		if (this.#closed) return;
		this.#closed = true;
		clearInterval(this.#flushTimer);
		this.#port.close();
		this.#tables.clear();
		this.#releaseClientLock();
		this.#failAll(error);
	}
	/** テーブルが 1 つだけなら、行を多めにまとめる */
	#updateBatchRows() {
		if (this.#batchRowsFixed) return;
		this.#batchRows.rows = this.#tables.size === 1 ? SINGLE_TABLE_BATCH_ROWS : KIBIBYTE;
	}
	/** 閉じた後の操作であれば例外を投げる */
	#ensureOpen() {
		if (this.#closed || this.#closing !== void 0) throw new Error("store is closed");
	}
	/** すべてのテーブルについて、メインスレッドに溜まっている行をワーカーへ送る */
	#flushTables() {
		for (const { table } of this.#tables.values()) table.flush();
	}
	/** JSON のテキストの並びをワーカーへ送る */
	#appendJson(table, texts) {
		this.#ensureOpen();
		const { data, lengths } = encodeStrings(texts);
		const request = {
			type: "appendJson",
			table,
			data,
			lengths
		};
		this.#port.postMessage(request, [data.buffer, lengths.buffer]);
	}
	/** カラム単位のデータをワーカーへ送る */
	#append(table, rowCount, columns) {
		this.#ensureOpen();
		const wireColumns = columns.map((column) => column.type === "string" ? encodeStringColumn(column) : column);
		const request = {
			type: "append",
			table,
			rowCount,
			columns: wireColumns
		};
		this.#port.postMessage(request, transferablesOfWire(wireColumns));
	}
	/** 応答を返す依頼をワーカーへ送り、その応答を待つ */
	#request(body) {
		const id = this.#nextRequestId;
		this.#nextRequestId += 1;
		const { promise, resolve, reject } = Promise.withResolvers();
		this.#pending.set(id, {
			resolve,
			reject
		});
		const request = {
			...body,
			id
		};
		try {
			this.#port.postMessage(request);
		} catch (error) {
			this.#pending.delete(id);
			reject(error);
		}
		return promise;
	}
	/** ワーカーからのメッセージを処理する */
	#handleResponse(response) {
		if (response.type === "retentionDrop") {
			try {
				this.onRetentionDrop?.({
					table: response.table,
					segments: response.segments,
					bytes: response.bytes,
					droppedBeforeMs: response.droppedBeforeMs
				});
			} catch {}
			return;
		}
		if (response.type === "retentionDropFailed") {
			try {
				this.onRetentionDropFailed?.({
					table: response.table,
					segments: response.segments,
					bytes: response.bytes,
					droppedBeforeMs: response.droppedBeforeMs
				});
			} catch {}
			return;
		}
		if (response.type === "dropped") {
			this.#droppedRows += response.rows;
			try {
				this.onDropped?.({
					table: response.table,
					rows: response.rows,
					reason: response.reason
				});
			} catch {}
			return;
		}
		if (response.type === "storageError") {
			try {
				this.onStorageError?.({
					name: response.name,
					message: response.message,
					path: response.path
				});
			} catch {}
			return;
		}
		const pending = this.#pending.get(response.id);
		if (pending === void 0) return;
		this.#pending.delete(response.id);
		if (response.type === "result") pending.resolve(response.value);
		else if (response.code === "retentionConflict") pending.reject(retentionConflictError(response.message));
		else if (response.code === "schemaMismatch") pending.reject(schemaMismatchError(response.message));
		else if (response.code === "partitionSpecMismatch") pending.reject(partitionSpecMismatchError(response.message));
		else if (response.code === "tableKindMismatch") pending.reject(storeTableKindMismatchError(response.message));
		else if (response.code === "encryption") pending.reject(new StoreEncryptionError(response.message));
		else pending.reject(new Error(response.message));
	}
	/** 応答を待っている依頼をすべて失敗させる */
	#failAll(error) {
		for (const pending of this.#pending.values()) pending.reject(error);
		this.#pending.clear();
	}
};
// src/iceberg/paths.ts
/** 削除ベクターの Puffin の、拡張子を含む接尾辞 */
const PUFFIN_SUFFIX = ".puffin";
/** ストアが管理するファイルの、先頭のディレクトリ */
const TABLE_PREFIX = "tables/";
/** 削除ベクターの Puffin を、ストアのルートからの相対パスで作る */
function deletionVectorPathOf(table, version) {
	return `${TABLE_PREFIX}${table}/metadata/dv-${version}-${crypto.randomUUID()}${PUFFIN_SUFFIX}`;
}
/** 削除ベクターの Puffin の相対パスかを返す */
function isDeletionVectorPath(path) {
	return path.startsWith(TABLE_PREFIX) && path.endsWith(PUFFIN_SUFFIX);
}
// src/iceberg/puffin.ts
/** UTF-8 の JSON から、必須の文字列を取り出す */
function memberString(value, key) {
	if (typeof value !== "object" || value === null) throw new Error("Puffin footer is not an object");
	const member = Reflect.get(value, key);
	if (typeof member !== "string") throw new TypeError(`Puffin footer member is not a string: key=${key}`);
	return member;
}
/** UTF-8 の JSON から、必須の数値を取り出す */
function memberNumber(value, key) {
	if (typeof value !== "object" || value === null) throw new Error("Puffin footer is not an object");
	const member = Reflect.get(value, key);
	if (typeof member !== "number" || !Number.isSafeInteger(member) || member < 0) throw new Error(`Puffin footer member is not a non-negative safe integer: key=${key}`);
	return member;
}
/** Puffin の Footer から Blob の情報を読む */
function blobsOf(bytes) {
	if (bytes.byteLength < 16) throw new Error("Puffin file is too short");
	const payloadSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bytes.byteLength - 12, true);
	const payloadStart = bytes.byteLength - 12 - payloadSize;
	if (payloadStart < 4) throw new Error("Puffin footer payload is out of range");
	const payload = new TextDecoder().decode(bytes.subarray(payloadStart, payloadStart + payloadSize));
	const parsed = JSON.parse(payload);
	if (typeof parsed !== "object" || parsed === null) throw new Error("Puffin footer is not an object");
	const blobs = Reflect.get(parsed, "blobs");
	if (!Array.isArray(blobs)) throw new TypeError("Puffin footer has no blobs");
	return blobs.map((blob) => {
		const type = memberString(blob, "type");
		const offset = memberNumber(blob, "offset");
		const length = memberNumber(blob, "length");
		const properties = typeof blob === "object" && blob !== null ? Reflect.get(blob, "properties") : void 0;
		const referencedDataFile = memberString(properties, "referenced-data-file");
		const cardinality = Number(memberString(properties, "cardinality"));
		if (!Number.isSafeInteger(cardinality) || cardinality < 0) throw new Error("Puffin blob cardinality is not a non-negative safe integer");
		return {
			type,
			offset,
			length,
			referencedDataFile,
			cardinality
		};
	});
}
/** 削除ベクターを 1 つの Puffin ファイルにまとめる */
async function buildPuffinDeletionVectors(vectors) {
	if (vectors.length === 0) throw new Error("deletion vectors must not be empty");
	await ensurePackagedWasm();
	const request = vectors.map((vector) => ({
		referencedDataFile: vector.referencedDataFile,
		positions: vector.positions.map((position) => position.toString())
	}));
	const bytes = callInitializedWasm(() => buildDeletionVectors(JSON.stringify(request)));
	const blobs = blobsOf(bytes);
	if (blobs.some((blob) => blob.type !== "deletion-vector-v1")) throw new Error("Puffin file has an unexpected blob type");
	return {
		bytes,
		blobs
	};
}
// src/iceberg/rows.ts
/** Parquet のカラムから、指定した位置の値を取り出す */
function columnValueAt(column, position) {
	if (column === void 0) return;
	if (column.validity !== void 0 && column.validity[position] === 0) return;
	switch (column.type) {
		case "boolean": return column.values[position] !== 0;
		case "int32":
		case "float32":
		case "float64":
		case "string": return column.values[position];
		case "int64":
		case "timestamp":
		case "binary": return column.values[position];
		default: return;
	}
}
/** Parquet の行を、ユーザーのカラム名を持つオブジェクトにする */
function rowAt(columns, fields, position) {
	const row = {};
	for (const field of fields) {
		const value = columnValueAt(columns.get(field.name), position);
		if (field.name === "__proto__") Object.defineProperty(row, field.name, {
			value,
			writable: true,
			enumerable: true,
			configurable: true
		});
		else row[field.name] = value;
	}
	return row;
}
// src/iceberg/delete.ts
/** データファイル 1 つを読み、述語に一致する新しい位置を返す */
async function scanDataFile(input, dataFile) {
	const segment = input.segments.find((candidate) => candidate.path === dataFile.relativePath);
	if (segment === void 0) throw new Error(`data file is missing from the snapshot: path=${dataFile.relativePath}`);
	const handle = await input.getFile(segment);
	const result = await readParquetColumns(handle, { columns: input.fields.map((field) => field.name) });
	if (result.truncated) throw new Error(`too many rows to delete: path=${dataFile.relativePath}`);
	const columns = new Map(result.columns.map((column) => [column.name, column]));
	const positions = new Set(input.existing.get(dataFile.relativePath) ?? /* @__PURE__ */ new Set());
	const before = positions.size;
	for (let position = 0; position < result.numRows; position += 1) if (input.predicate(rowAt(columns, input.fields, position))) positions.add(String(position));
	return {
		positions,
		newlyDeleted: positions.size - before
	};
}
/** 述語に一致する行の位置を、データファイルごとに集める */
async function scanForDeletions(input) {
	const affected = /* @__PURE__ */ new Map();
	let newlyDeleted = 0;
	for (const dataFile of input.dataFiles) {
		const { positions, newlyDeleted: added } = await scanDataFile(input, dataFile);
		newlyDeleted += added;
		if (positions.size > 0) affected.set(dataFile.relativePath, positions);
	}
	return {
		affected,
		newlyDeleted
	};
}
/** 位置を `bigint` の昇順で比べる */
function comparePositions(left, right) {
	if (left < right) return -1;
	if (left > right) return 1;
	return 0;
}
/** Puffin と削除 manifest 用のカタログ情報を書き出す */
async function writeDeletionVectors(input) {
	const dataFilesByRelativePath = input.dataFiles === void 0 ? void 0 : new Map(input.dataFiles.map((file) => [file.relativePath, file]));
	const puffin = await buildPuffinDeletionVectors([...input.affected].map(([relativePath, positions]) => ({
		referencedDataFile: `opfs://${input.directory}/${relativePath}`,
		positions: [...positions].map(BigInt).toSorted(comparePositions)
	})));
	const puffinRelativePath = deletionVectorPathOf(input.table, input.version);
	await writeIcebergFile(input.directory, puffinRelativePath, puffin.bytes);
	const prefix = `opfs://${input.directory}/`;
	const deleteFiles = [];
	for (const blob of puffin.blobs) {
		if (!blob.referencedDataFile.startsWith(prefix)) throw new Error(`invalid deletion vector data file: path=${blob.referencedDataFile}`);
		const relativePath = blob.referencedDataFile.slice(prefix.length);
		if (dataFilesByRelativePath !== void 0 && !dataFilesByRelativePath.has(relativePath)) throw new Error(`deletion vector data file is unknown: path=${relativePath}`);
		const parsed = parseSealedSegmentPath(relativePath);
		if (parsed === void 0) throw new Error(`invalid deletion vector data file: path=${relativePath}`);
		const { partitionStartMs } = parsed;
		if (partitionStartMs !== void 0 && partitionStartMs > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`deletion vector partition is too large: path=${relativePath}`);
		if (input.affected.get(relativePath) === void 0) throw new Error(`deletion vector positions are missing: path=${relativePath}`);
		deleteFiles.push({
			puffinPath: `opfs://${input.directory}/${puffinRelativePath}`,
			puffinRelativePath,
			puffinSizeInBytes: String(puffin.bytes.byteLength),
			referencedDataFile: relativePath,
			contentOffset: String(blob.offset),
			contentSizeInBytes: String(blob.length),
			cardinality: String(blob.cardinality),
			partitionStartMs: partitionStartMs === void 0 ? 0 : Number(partitionStartMs),
			addedSnapshotId: input.version,
			dataSequenceNumber: input.version,
			newlyAdded: true
		});
	}
	return {
		puffinRelativePath,
		deleteFiles
	};
}
// src/iceberg/roaring.ts
/** Blob の Magic (D1 D3 39 64) */
const DELETION_VECTOR_MAGIC = [
	209,
	211,
	57,
	100
];
/** run container を使わない形式の cookie */
const SERIAL_COOKIE_NO_RUNCONTAINER = 12346;
/** run container を使う形式の cookie。下位 16 bit だけを使う */
const SERIAL_COOKIE = 12347;
/** run container を使う形式で、オフセットを省略できるコンテナ数の上限 */
const NO_OFFSET_THRESHOLD = 4;
/** 1 つの 32 bit コンテナに含められる値の数 */
const CONTAINER_SIZE = 65536;
/** 読み取りの残りが足りることを確かめる */
function require(position, length, end) {
	if (position + length > end) throw new Error("deletion vector bitmap is truncated");
}
/** cookie とコンテナの数を読む */
function readCookie(view, start, end) {
	require(start, 4, end);
	const cookie = view.getUint32(start, true);
	const position = start + 4;
	if (cookie === SERIAL_COOKIE_NO_RUNCONTAINER) {
		require(position, 4, end);
		return {
			containerCount: view.getUint32(position, true),
			hasRuns: false,
			position: position + 4
		};
	}
	if (cookie % CONTAINER_SIZE === SERIAL_COOKIE) return {
		containerCount: Math.floor(cookie / CONTAINER_SIZE) + 1,
		hasRuns: true,
		position
	};
	throw new Error("deletion vector bitmap has an unknown cookie");
}
/** run container のビットセットを読む */
function readRunBitmap(view, position, containerCount, end) {
	const length = Math.ceil(containerCount / 8);
	require(position, length, end);
	const runBitmap = new Uint8Array(length);
	for (let index = 0; index < length; index += 1) runBitmap[index] = view.getUint8(position + index);
	return {
		runBitmap,
		position: position + length
	};
}
/** コンテナのキーと cardinality を読む */
function readHeaders(view, position, containerCount, end) {
	require(position, containerCount * 4, end);
	const keys = [];
	const cardinalities = [];
	for (let index = 0; index < containerCount; index += 1) {
		keys.push(view.getUint16(position, true));
		cardinalities.push(view.getUint16(position + 2, true) + 1);
		position += 4;
	}
	return {
		keys,
		cardinalities,
		position
	};
}
/** コンテナ本体のオフセットを読む */
function readOffsets(view, position, containerCount, end) {
	require(position, containerCount * 4, end);
	const offsets = [];
	for (let index = 0; index < containerCount; index += 1) {
		offsets.push(view.getUint32(position, true));
		position += 4;
	}
	return {
		offsets,
		position
	};
}
/** 配列コンテナを読み、次のコンテナの位置を返す */
function readArrayContainer(view, start, end, cardinality, emit) {
	require(start, cardinality * 2, end);
	for (let item = 0; item < cardinality; item += 1) emit(view.getUint16(start + item * 2, true));
	return start + cardinality * 2;
}
/** ビットセットコンテナを読み、次のコンテナの位置を返す */
function readBitsetContainer(view, start, end, cardinality, emit) {
	require(start, 8192, end);
	let seen = 0;
	for (let word = 0; word < 1024; word += 1) {
		const value = view.getBigUint64(start + word * 8, true);
		if (value !== 0n) {
			for (let bit = 0n; bit < 64n; bit += 1n) if ((value & 1n << bit) !== 0n) {
				emit(word * 64 + Number(bit));
				seen += 1;
			}
		}
	}
	if (seen !== cardinality) throw new Error("deletion vector bitset container has a wrong cardinality");
	return start + 8192;
}
/** run コンテナを読み、次のコンテナの位置を返す */
function readRunContainer(view, start, end, cardinality, emit) {
	require(start, 2, end);
	const runCount = view.getUint16(start, true);
	const runsEnd = start + 2 + runCount * 4;
	require(start, 2 + runCount * 4, end);
	let values = 0;
	for (let run = 0; run < runCount; run += 1) {
		const first = view.getUint16(start + 2 + run * 4, true);
		const length = view.getUint16(start + 2 + run * 4 + 2, true);
		for (let step = 0; step <= length; step += 1) {
			emit(first + step);
			values += 1;
		}
	}
	if (values !== cardinality) throw new Error("deletion vector run container has a wrong cardinality");
	return runsEnd;
}
/** 32 bit の Roaring bitmap を読み、コンテナごとの値を返す */
function readRoaringContainers(view, start, end, emit) {
	const { containerCount, hasRuns, position: headerPosition } = readCookie(view, start, end);
	if (containerCount > CONTAINER_SIZE) throw new Error("deletion vector bitmap has too many containers");
	let position = headerPosition;
	let runBitmap = /* @__PURE__ */ new Uint8Array(0);
	if (hasRuns) {
		const { runBitmap: runs, position: runsPosition } = readRunBitmap(view, position, containerCount, end);
		runBitmap = runs;
		position = runsPosition;
	}
	const { keys, cardinalities, position: headersPosition } = readHeaders(view, position, containerCount, end);
	position = headersPosition;
	let offsets = [];
	const hasOffsets = !hasRuns || containerCount >= NO_OFFSET_THRESHOLD;
	if (hasOffsets) {
		const { offsets: read, position: offsetsPosition } = readOffsets(view, position, containerCount, end);
		offsets = read;
		position = offsetsPosition;
	}
	const dataStart = start;
	for (let index = 0; index < containerCount; index += 1) {
		const cardinality = cardinalities[index];
		if (cardinality === void 0) throw new Error("deletion vector bitmap container is missing");
		const isRun = hasRuns && ((runBitmap[index >>> 3] ?? 0) & 1 << (index & 7)) !== 0;
		const containerStart = hasOffsets ? dataStart + (offsets[index] ?? 0) : position;
		const high = (keys[index] ?? 0) * CONTAINER_SIZE;
		const emitLow = (low) => {
			emit(high + low);
		};
		if (isRun) position = readRunContainer(view, containerStart, end, cardinality, emitLow);
		else if (cardinality > 4096) position = readBitsetContainer(view, containerStart, end, cardinality, emitLow);
		else position = readArrayContainer(view, containerStart, end, cardinality, emitLow);
	}
}
/**
* 削除ベクターの Blob から、削除する行の位置を読む
*
* 位置は、データファイルの先頭を 0 とした行番号である。64 bit の値として返す。
* 長さ、Magic、CRC-32 を検証し、壊れている Blob は例外にする。
*/
async function decodeDeletionVector(blob) {
	await ensurePackagedWasm();
	callInitializedWasm(() => {
		verifyDeletionVector(blob);
	});
	if (blob.byteLength < 12) throw new Error("deletion vector is too short");
	const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
	const length = view.getUint32(0, false);
	if (4 + length + 4 !== blob.byteLength) throw new Error("deletion vector length does not match the blob");
	for (let index = 0; index < DELETION_VECTOR_MAGIC.length; index += 1) if (blob[4 + index] !== DELETION_VECTOR_MAGIC[index]) throw new Error("deletion vector magic does not match");
	const bitmapStart = 8;
	const bitmapEnd = 4 + length;
	if (bitmapEnd - bitmapStart < 8) throw new Error("deletion vector bitmap is truncated");
	if (view.getBigUint64(bitmapStart, true) !== 1n) throw new Error("deletion vector has an unsupported bitmap count");
	const key = BigInt(view.getUint32(16, true));
	const positions = [];
	readRoaringContainers(view, 20, bitmapEnd, (low) => {
		positions.push(key << 32n | BigInt(low));
	});
	return positions;
}
// src/iceberg/positions.ts
/** 数値の文字列を、負でない安全な整数として読む */
function longOf(text, name) {
	const value = Number(text);
	if (!Number.isSafeInteger(value) || value < 0) throw new Error(`deletion vector ${name} is not a non-negative safe integer`);
	return value;
}
/**
* 削除ファイルの一覧から、データファイルごとの削除位置を読む
*
* 同じ Puffin を参照する削除ファイルは、1 回だけ読む。位置は 10 進の文字列にする。
* `cache` を渡すと、呼び出しをまたいで読み込んだ Puffin を再利用する。
*/
async function readDeletionPositions(storeDirectory, deleteFiles, cache = /* @__PURE__ */ new Map()) {
	const positions = /* @__PURE__ */ new Map();
	if (deleteFiles.length === 0) return positions;
	for (const file of deleteFiles) {
		let loaded = cache.get(file.puffinRelativePath);
		if (loaded === void 0) {
			loaded = await readIcebergFile(storeDirectory, file.puffinRelativePath);
			cache.set(file.puffinRelativePath, loaded);
		}
		const offset = longOf(file.contentOffset, "content offset");
		const length = longOf(file.contentSizeInBytes, "content size");
		if (offset + length > loaded.byteLength) throw new Error(`deletion vector is out of range: path=${file.puffinRelativePath}`);
		const decoded = await decodeDeletionVector(loaded.subarray(offset, offset + length));
		let target = positions.get(file.referencedDataFile);
		if (target === void 0) {
			target = /* @__PURE__ */ new Set();
			positions.set(file.referencedDataFile, target);
		}
		for (const position of decoded) target.add(position.toString());
	}
	return positions;
}
// src/iceberg/segments.ts
/** 2 つのセグメントが同じテーブルの同じパーティションにあるかを返す */
function isSamePartition(left, right) {
	return left.table === right.table && left.partitionStartMs === right.partitionStartMs && left.partitionName === right.partitionName;
}
/**
* `input` が `output` にまとめられた入力かを返す
*
* 出力の連番の範囲が、入力の連番の範囲を含むかどうかで判定する。
*/
function isInputOf(output, input) {
	return isSamePartition(output, input) && input.sequence >= output.sequence && input.lastSequence <= output.lastSequence;
}
/**
* 同じパーティションにあるかを返す（テーブルを見ない版）
*
* 連番はテーブルとパーティションの組で数えるため、通常は [`isSamePartition`] を使う。
*/
function hasSamePartitionRange(left, right) {
	return left.partitionStartMs === right.partitionStartMs && left.partitionName === right.partitionName;
}
/**
* 2 つのセグメントの連番の範囲が、どちらか一方を含むかを返す
*
* 過去に落ちた書き換えの出力を、現在のカタログのセグメントと重なるものとして
* 見つけるときに使う。連番はテーブルとパーティションの組で数えるため、
* パーティションを比べないと別のパーティションのセグメントを誤認する。
*/
function rangesOverlap(left, right) {
	return isSamePartition(left, right) && left.sequence <= right.lastSequence && right.sequence <= left.lastSequence;
}
// src/iceberg/compact.ts
/** 出力の行範囲に含まれる入力を、連番の昇順で返す */
function inputsOf(output, replaced) {
	const inRange = replaced.filter((input) => isInputOf(output, input));
	if (inRange.length > 0) return inRange.toSorted((left, right) => left.sequence < right.sequence ? -1 : 1);
	return replaced.filter((input) => isSamePartition(output, input)).toSorted((left, right) => left.sequence < right.sequence ? -1 : 1);
}
/** 入出力の行位置を対応させ、出力ごとの削除位置を返す */
async function mapDeletedPositions(directory, previous, outputs, replaced, encryption) {
	const deleted = await readDeletionPositions(directory, previous.deleteFiles ?? []);
	const counts = new Map(previous.dataFiles.map((file) => [file.relativePath, BigInt(file.recordCount)]));
	const affected = /* @__PURE__ */ new Map();
	for (const output of outputs) {
		const inputs = inputsOf(output, replaced);
		if (inputs.length === 0) throw new Error(`compaction input is missing: output=${output.path}`);
		const inputCounts = [];
		for (const input of inputs) inputCounts.push(input.rows ?? counts.get(input.path) ?? await readRecordCountOf(directory, input, encryption));
		if (inputCounts.reduce((total, rows) => total + rows, 0n) !== (output.rows ?? 0n)) throw new Error(`compaction row count mismatch: output=${output.path}`);
		let offset = 0n;
		const positions = /* @__PURE__ */ new Set();
		for (const [inputIndex, input] of inputs.entries()) {
			const rows = inputCounts[inputIndex] ?? 0n;
			const inputPath = input.path;
			const deletedPositions = [...deleted.get(inputPath) ?? []];
			for (const position of deletedPositions) {
				const index = BigInt(position);
				if (index < 0n || index >= rows) throw new Error(`deletion vector position is out of range: path=${inputPath}`);
				positions.add((offset + index).toString());
			}
			offset += rows;
		}
		if (positions.size > 0) affected.set(output.path, positions);
	}
	return affected;
}
/** コンパクションで置き換えた入力の削除ベクターを、出力向けに作り直す */
async function buildCompactionDeletionVectors(input) {
	if (input.previous === void 0 || (input.previous.deleteFiles?.length ?? 0) === 0) return [];
	const affected = await mapDeletedPositions(input.directory, input.previous, input.outputs, input.replaced, input.encryption);
	if (affected.size === 0) return [];
	const { deleteFiles } = await writeDeletionVectors({
		directory: input.directory,
		table: input.table,
		version: input.version,
		affected,
		dataFiles: input.outputs.map((output) => ({ relativePath: output.path }))
	});
	return deleteFiles;
}
// src/iceberg/errors.ts
/** スナップショットを開いたまま、そのストアのコミットやコンパクションを呼んだ */
var SnapshotOpenError = class extends Error {
	constructor(operation) {
		super(`cannot ${operation} while an iceberg snapshot of this store is open: close it first`);
		this.name = "SnapshotOpenError";
	}
};
/** 未公開のセグメントがあるため、コンパクションを行えなかった */
var UnpublishedSegmentsError = class extends Error {
	constructor() {
		super("cannot compact: unpublished segments exist");
		this.name = "UnpublishedSegmentsError";
	}
};
/** 指定したバージョンのスナップショットが、カタログに残っていない */
var SnapshotVersionNotFoundError = class extends Error {
	constructor(version) {
		super(`snapshot version is not found: version=${version}`);
		this.name = "SnapshotVersionNotFoundError";
	}
};
/** 指定した時刻以前のスナップショットが、どの登録テーブルの snapshot-log にも残っていない */
var SnapshotAtNotFoundError = class extends Error {
	/** 指定した時刻 (エポックミリ秒) */
	timestampMs;
	constructor(timestampMs) {
		super(`snapshot at the given time is not found: timestampMs=${timestampMs}`);
		this.name = "SnapshotAtNotFoundError";
		this.timestampMs = timestampMs;
	}
};
/**
* カタログに保存しているスキーマ、または共有しているエンジンの既存の登録のスキーマと、
* 登録しようとしているスキーマが違う
*
* 末尾へのカラム追加でない変更と、NULL を許容しない追加カラムに既定値が無い場合を
* 含む。同じ名前を別の種別のテーブルとして登録しようとした場合と、partition spec
* だけが違う場合は、それぞれ別のエラーになる。
*/
var SchemaMismatchError = class extends Error {
	constructor(table) {
		super(`schema does not match the existing table: table=${table}`);
		this.name = "SchemaMismatchError";
	}
};
/**
* カタログに保存している partition spec、または共有しているエンジンの既存の登録の
* partition spec と、登録しようとしている指定が違う
*/
var PartitionSpecMismatchError = class extends Error {
	constructor(table) {
		super(`partition spec does not match the existing table: table=${table}`);
		this.name = "PartitionSpecMismatchError";
	}
};
/**
* 同じ名前のテーブルを、スカラーカラムのテーブルと JSON テーブルの別の種別で
* 登録しようとした
*
* このタブの登録、カタログの metadata.json から判定した種別、共有しているエンジンの
* 登録のどれかが別の種別であれば返す。スキーマや partition spec の不一致より先に判定し、
* それらのエラーとは区別する。エンジンとカタログの登録は変更しない。
*/
var TableKindMismatchError = class extends Error {
	constructor(table) {
		super(`table kind does not match the existing table: table=${table}`);
		this.name = "TableKindMismatchError";
	}
};
/** 保持期間が、テーブルの partition spec の時間 transform のウィンドウの幅より短い */
var RetentionShorterThanPartitionUnitError = class extends Error {
	/** テーブルの名前 */
	table;
	/** テーブルの保持期間 (ミリ秒) */
	maxAgeMs;
	/** 時間 transform のウィンドウの幅 (ミリ秒) */
	unitMs;
	constructor(table, maxAgeMs, unitMs) {
		super(`retention is shorter than the partition unit: table=${table}, maxAgeMs=${maxAgeMs}, unitMs=${unitMs}`);
		this.name = "RetentionShorterThanPartitionUnitError";
		this.table = table;
		this.maxAgeMs = maxAgeMs;
		this.unitMs = unitMs;
	}
};
// src/iceberg/filter.ts
/** フィルタで比べられる値かどうかを返す */
function isFilterScalar(value) {
	return typeof value === "boolean" || typeof value === "number" || typeof value === "bigint" || typeof value === "string" || value instanceof Uint8Array;
}
/** カラムの型に合う値かどうかを返す */
function valueMatchesType(type, value) {
	switch (type) {
		case "boolean": return typeof value === "boolean";
		case "int32":
		case "float32":
		case "float64": return typeof value === "number";
		case "int64": return typeof value === "bigint";
		case "string": return typeof value === "string";
		case "binary": return value instanceof Uint8Array;
		default: return false;
	}
}
/** 同じ型の値どうしを比べる */
function compareSameType(left, right) {
	if (typeof left === "bigint" && typeof right === "bigint") {
		if (left < right) return -1;
		return left > right ? 1 : 0;
	}
	if (typeof left === "number" && typeof right === "number") {
		if (left < right) return -1;
		return left > right ? 1 : 0;
	}
	if (typeof left === "boolean" && typeof right === "boolean") {
		if (left === right) return 0;
		return left ? 1 : -1;
	}
	if (typeof left === "string" && typeof right === "string") {
		if (left < right) return -1;
		return left > right ? 1 : 0;
	}
	if (left instanceof Uint8Array && right instanceof Uint8Array) {
		const length = Math.min(left.length, right.length);
		for (let index = 0; index < length; index += 1) {
			const difference = (left[index] ?? 0) - (right[index] ?? 0);
			if (difference !== 0) return difference < 0 ? -1 : 1;
		}
		if (left.length === right.length) return 0;
		return left.length < right.length ? -1 : 1;
	}
	throw new TypeError("filter values have different types");
}
/** 行がフィルタに一致するかどうかを返す */
function matchesFilter(row, filter) {
	if ("and" in filter) return filter.and.every((child) => matchesFilter(row, child));
	if ("or" in filter) return filter.or.some((child) => matchesFilter(row, child));
	if ("not" in filter) return !matchesFilter(row, filter.not);
	const value = row[filter.column];
	if (filter.op === "isNull") return value === null || value === void 0;
	if (filter.op === "notNull") return value !== null && value !== void 0;
	if (value === null || value === void 0 || !("value" in filter)) return false;
	if (typeof value !== typeof filter.value || value instanceof Uint8Array !== filter.value instanceof Uint8Array) return false;
	if (!isFilterScalar(value)) return false;
	const order = compareSameType(value, filter.value);
	switch (filter.op) {
		case "eq": return order === 0;
		case "lt": return order < 0;
		case "lte": return order <= 0;
		case "gt": return order > 0;
		case "gte": return order >= 0;
		default: return false;
	}
}
/** 統計の下限と上限から、カラムの値を読む */
function decodeBound(type, bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	switch (type) {
		case "boolean": return bytes.byteLength >= 1 ? bytes[0] !== 0 : void 0;
		case "int32": return bytes.byteLength >= 4 ? view.getInt32(0, true) : void 0;
		case "int64": return bytes.byteLength >= 8 ? view.getBigInt64(0, true) : void 0;
		case "float32": return bytes.byteLength >= 4 ? view.getFloat32(0, true) : void 0;
		case "float64": return bytes.byteLength >= 8 ? view.getFloat64(0, true) : void 0;
		case "string": return new TextDecoder().decode(bytes);
		case "binary": return new Uint8Array(bytes);
		default: return;
	}
}
/** 統計が、フィルタに一致する行を含みうるかどうかを返す */
function mayMatchStatistics(statistics, fields, filter) {
	if (statistics === void 0) return true;
	if ("and" in filter) return filter.and.every((child) => mayMatchStatistics(statistics, fields, child));
	if ("or" in filter) return filter.or.some((child) => mayMatchStatistics(statistics, fields, child));
	if ("not" in filter) return true;
	const index = fields.findIndex((field) => field.name === filter.column);
	const field = fields[index];
	if (field === void 0) throw new RangeError(`unknown filter column: column=${filter.column}`);
	const fieldId = index + 1;
	if (filter.op === "isNull") {
		const nullCount = statistics.nullValueCounts.get(fieldId);
		return nullCount === void 0 || nullCount > 0n;
	}
	if (filter.op === "notNull") {
		const valueCount = statistics.valueCounts.get(fieldId);
		const nullCount = statistics.nullValueCounts.get(fieldId);
		return valueCount === void 0 || nullCount === void 0 || valueCount > nullCount;
	}
	if (!("value" in filter)) return true;
	if (!valueMatchesType(field.type, filter.value)) throw new RangeError(`filter value does not match the column type: column=${filter.column}, type=${field.type}`);
	const lowerBytes = statistics.lowerBounds.get(fieldId);
	const upperBytes = statistics.upperBounds.get(fieldId);
	if (lowerBytes === void 0 || upperBytes === void 0) return true;
	const lower = decodeBound(field.type, lowerBytes);
	const upper = decodeBound(field.type, upperBytes);
	if (lower === void 0 || upper === void 0) return true;
	if (!valueMatchesType(field.type, lower) || !valueMatchesType(field.type, upper)) return true;
	switch (filter.op) {
		case "eq": return compareSameType(lower, filter.value) <= 0 && compareSameType(upper, filter.value) >= 0;
		case "lt": return compareSameType(lower, filter.value) < 0;
		case "lte": return compareSameType(lower, filter.value) <= 0;
		case "gt": return compareSameType(upper, filter.value) > 0;
		case "gte": return compareSameType(upper, filter.value) >= 0;
		default: return true;
	}
}
/**
* フィルタが、テーブルのカラムと型に対して正しいことを確かめる
*
* 統計の有無にかかわらず、読み取りの開始時に 1 回だけ呼ぶ。ファイルごとの統計判定で
* 検証すると、統計のないファイルだけ不正なフィルタが素通りしたり、`and` の前段で
* ファイルが刈られた後段が検証されなかったりする。
*/
function validateFilter(fields, filter) {
	if ("and" in filter) {
		for (const child of filter.and) validateFilter(fields, child);
		return;
	}
	if ("or" in filter) {
		for (const child of filter.or) validateFilter(fields, child);
		return;
	}
	if ("not" in filter) {
		validateFilter(fields, filter.not);
		return;
	}
	const field = fields.find((candidate) => candidate.name === filter.column);
	if (field === void 0) throw new RangeError(`unknown filter column: column=${filter.column}`);
	if (!("value" in filter)) return;
	if (!valueMatchesType(field.type, filter.value)) throw new RangeError(`filter value does not match the column type: column=${filter.column}, type=${field.type}`);
}
// src/iceberg/gc.ts
/** ストアがほかのワーカーで開かれていることを表すエラーの接頭辞 */
const STORE_ALREADY_OPEN_PREFIX = "store is already open in another worker:";
/** Iceberg のストアが保存するファイルかどうか */
function isKnownStoredFile(path) {
	return parseSealedSegmentPath(path) !== void 0 || isDeletionVectorPath(path);
}
/** ストアがほかのワーカーで開かれているかどうか */
function isStoreAlreadyOpen(error) {
	return error instanceof Error && error.message.startsWith(STORE_ALREADY_OPEN_PREFIX);
}
/**
* カタログが参照していない Parquet と Puffin を削除する
*
* ストアがほかのワーカーで開かれている場合は、ファイルの安全性を優先して何もしない。
* 戻り値が undefined の場合は、ほかのワーカーが開いているため実行しなかったことを表す。
*/
async function gcOrphanFiles(directory, catalog, catalogName, encryption) {
	let storage;
	try {
		storage = await OpfsStorage.open(directory);
	} catch (error) {
		if (isStoreAlreadyOpen(error)) return;
		throw error;
	}
	try {
		await storage.bindIcebergCatalog(catalogName, encryption);
		const tables = await catalog.listTables();
		const entries = await storage.list();
		const retired = await catalog.retiredFiles();
		const referenced = /* @__PURE__ */ new Set();
		for (const table of tables) {
			const record = await catalog.load(table);
			if (record !== void 0) {
				for (const file of record.dataFiles) referenced.add(file.relativePath);
				for (const file of record.deleteFiles ?? []) referenced.add(file.puffinRelativePath);
			}
			for (const version of await catalog.listVersions(table)) {
				for (const file of version.dataFiles) referenced.add(file.relativePath);
				for (const file of version.deleteFiles ?? []) referenced.add(file.puffinRelativePath);
			}
		}
		const pending = new Set(retired.filter((path) => !referenced.has(path) && isKnownStoredFile(path)));
		const deleted = [];
		const candidates = entries.filter(({ path }) => (pending.has(path) || tables.length > 0 && !referenced.has(path)) && isKnownStoredFile(path));
		const failed = /* @__PURE__ */ new Set();
		for (const { path } of candidates) try {
			await storage.delete(path);
			await storage.pruneEmptySegmentPartition(path);
			deleted.push(path);
		} catch {
			failed.add(path);
			pending.add(path);
		}
		if (failed.size > 0) await catalog.publishMaintenance([], /* @__PURE__ */ new Map(), failed);
		await catalog.forgetRetiredFiles([...pending].filter((path) => !failed.has(path)));
		return {
			deleted,
			kept: entries.length - deleted.length
		};
	} finally {
		await storage.close();
	}
}
/**
* カタログと OPFS の対応を照合してから、データをすべて破棄する
*
* カタログが無い場合は作らない。古い版のカタログは開いた時点で更新され、照合に
* 失敗した場合は削除せずに残る。
*/
async function destroyIcebergStorage(directory, catalogName) {
	await navigator.locks.request(catalogLockName(catalogName), { ifAvailable: true }, async (lock) => {
		if (lock === null) throw new Error(`iceberg catalog is in use: name=${catalogName}`);
		if (!(await indexedDB.databases()).some((database) => database.name === catalogName)) {
			await OpfsStorage.destroy(directory, catalogName);
			return;
		}
		const catalog = await IcebergCatalog.open(catalogName);
		try {
			await catalog.bindDirectory(directory, "destroy");
			await OpfsStorage.destroy(directory, catalogName);
		} finally {
			catalog.close();
		}
		await IcebergCatalog.delete(catalogName);
	});
}
// src/iceberg/migration.ts
/** 元の manifest には平文のサイズや列統計があるため、再利用せず全件を書き直す */
function buildEncryptedCopyRecord(source, directory, sizes, deleteFiles) {
	const history = partitionHistoryOfMetadata(source.metadataBytes);
	if (history === void 0) throw new Error(`invalid partition history: table=${source.table}`);
	const dataFiles = source.dataFiles.map(({ statistics: _statistics, ...file }) => {
		const size = sizes.get(file.relativePath);
		if (size === void 0) throw new Error(`missing encrypted size: path=${file.relativePath}`);
		return {
			...file,
			path: `opfs://${directory}/${file.relativePath}`,
			sizeInBytes: size.toString(),
			splitOffsets: []
		};
	});
	return buildHistorySnapshot({
		...source,
		tablePath: `opfs://${directory}/tables/${source.table}`,
		dataFiles,
		deleteFiles
	}, [], currentPartitionOf(history), history.specs, history.currentSpecId);
}
/** エンジンを起動せず、公開されているセグメントだけを 1 つずつ再暗号化する */
async function copyTable(record, source, reader, destination, writer) {
	const sizes = /* @__PURE__ */ new Map();
	for (const file of record.dataFiles) {
		const path = file.relativePath;
		if (parseSealedSegmentPath(path)?.table !== record.table || file.path !== `opfs://${source}/${path}` || sizes.has(path)) throw new Error(`invalid source data file: path=${path}`);
		const stored = await reader.getFile(path);
		if (String(stored.size) !== file.sizeInBytes) throw new Error(`source data file size mismatch: path=${path}`);
		const bytes = await reader.read(path);
		try {
			await writer.create(path);
			let offset = 0;
			for (const piece of await splitParquet(bytes)) {
				await writer.write(path, offset, piece);
				offset += piece.byteLength;
			}
			await writer.sync(path);
		} finally {
			bytes.fill(0);
		}
		const size = writer.encryptedSize(path);
		if (size === void 0) throw new Error(`missing encrypted size: path=${path}`);
		sizes.set(path, size);
	}
	const affected = await readDeletionPositions(source, record.deleteFiles ?? []);
	let deleteFiles = [];
	if (affected.size > 0) ({deleteFiles} = await writeDeletionVectors({
		directory: destination,
		table: record.table,
		version: record.version + 1,
		affected,
		dataFiles: record.dataFiles
	}));
	return buildEncryptedCopyRecord(record, destination, sizes, deleteFiles);
}
/** どちらのロックも待たない。逆向きの複製や使用中のストアと相互待ちにならないようにする */
async function withStore(location, mode, operation) {
	await navigator.locks.request(catalogLockName(location.catalogName), { ifAvailable: true }, async (lock) => {
		if (lock === null) throw new Error(`iceberg catalog is in use: name=${location.catalogName}`);
		if (mode === "new") {
			if ((await indexedDB.databases()).some(({ name }) => name === location.catalogName)) throw new Error(`iceberg catalog already exists: name=${location.catalogName}`);
		}
		const storage = await OpfsStorage.open(location.directory, mode);
		try {
			const catalog = await IcebergCatalog.open(location.catalogName, mode);
			try {
				await operation(storage, catalog);
			} finally {
				catalog.close();
			}
		} finally {
			await storage.close();
		}
	});
}
/** 移行元の確認がすべて終わってから移行先を作り、成功した場合だけ公開する */
async function copyEncryptedStore(source, destination) {
	await withStore(source, "existing", async (reader, original) => {
		await original.verifyComplete(source.directory);
		await reader.verifyIcebergCatalog(source.catalogName, source.key);
		const retention = await original.loadTableRetention();
		const tables = await original.listTables();
		await withStore(destination, "new", async (writer, copy) => {
			await copy.beginCopy(destination.directory);
			await writer.bindIcebergCatalog(destination.catalogName, destination.key);
			const records = [];
			for (const table of tables) {
				validateName("table", table);
				const record = await original.load(table);
				if (record?.table !== table || record.tablePath !== `opfs://${source.directory}/tables/${table}`) throw new Error(`invalid source catalog record: table=${table}`);
				records.push(await copyTable(record, source.directory, reader, destination.directory, writer));
			}
			await copy.finishCopy(destination.directory, records, retention);
		});
	});
}
// src/iceberg/read.ts
/** データファイル 1 つ分の削除位置を読む。削除ベクターが無ければ空を返す */
async function deletedPositionsOf(directory, deleteFiles, relativePath, cache) {
	if (deleteFiles.length === 0) return /* @__PURE__ */ new Set();
	return (await readDeletionPositions(directory, deleteFiles, cache)).get(relativePath) ?? /* @__PURE__ */ new Set();
}
/** 1 つのデータファイルを読み、削除済みの位置を除いた行を返す */
async function readDataFile(input, dataFile, deleted) {
	const segment = input.segments.find((candidate) => candidate.table === input.table && candidate.path === dataFile.relativePath);
	if (segment === void 0) throw new Error(`data file is missing from the snapshot: path=${dataFile.relativePath}`);
	const file = await input.getFile(segment);
	const result = await readParquetColumns(file, { columns: input.fields.map((field) => field.name) });
	if (result.truncated) throw new Error(`too many rows to read: path=${dataFile.relativePath}`);
	const columns = new Map(result.columns.map((column) => [column.name, column]));
	const rows = [];
	for (let position = 0; position < result.numRows; position += 1) if (!deleted.has(String(position))) rows.push(rowAt(columns, input.fields, position));
	return rows;
}
/** カタログが参照するデータファイルを、削除ベクターを適用して読む */
async function readTableRows(input) {
	const rows = [];
	for await (const row of iterateTableRows(input)) rows.push(row);
	return rows;
}
/**
* カタログが参照するデータファイルを、1 ファイルずつ読む
*
* すべての行をメモリに載せない。ファイルの境界で待つため、読み取り中にファイルが
* 削除されても、次に読むファイルから取り直せる。
*/
async function* iterateTableRows(input) {
	if (input.where !== void 0) validateFilter(input.fields, input.where);
	const puffinCache = /* @__PURE__ */ new Map();
	for (const dataFile of input.dataFiles) {
		const statistics = dataFile.statistics === void 0 ? void 0 : fromCatalogStatistics(dataFile.statistics);
		if (input.where === void 0 || mayMatchStatistics(statistics, input.fields, input.where)) {
			const deleteFiles = input.deleteFiles.filter((file) => file.referencedDataFile === dataFile.relativePath);
			const fileRows = await readDataFile(input, dataFile, await deletedPositionsOf(input.directory, deleteFiles, dataFile.relativePath, puffinCache));
			for (const row of fileRows) if (input.where === void 0 || matchesFilter(row, input.where)) yield row;
		}
	}
}
/**
* JSON テーブルの行を、payload の JSON の値として読む
*
* 行の順序は、データファイルの順序と、ファイル内の行の位置の順序に従う。
* 削除ベクターに記録された位置の行は除く。
*/
async function readJsonTableRows(input) {
	const rows = [];
	for await (const row of iterateJsonTableRows(input)) rows.push(row);
	return rows;
}
/**
* JSON テーブルの行を、1 ファイルずつ読む
*
* 行の順序と削除ベクターの適用は [`readJsonTableRows`] と同じである。
*/
async function* iterateJsonTableRows(input) {
	const puffinCache = /* @__PURE__ */ new Map();
	for (const dataFile of input.dataFiles) {
		const segment = input.segments.find((candidate) => candidate.table === input.table && candidate.path === dataFile.relativePath);
		if (segment === void 0) throw new Error(`data file is missing from the snapshot: path=${dataFile.relativePath}`);
		const file = await input.getFile(segment);
		const result = await readParquetVariants(file, { columns: [input.payload] });
		if (result.truncated) throw new Error(`too many rows to read: path=${dataFile.relativePath}`);
		const values = result.columns[0]?.values ?? [];
		const deleteFiles = input.deleteFiles.filter((deleteFile) => deleteFile.referencedDataFile === dataFile.relativePath);
		const deleted = await deletedPositionsOf(input.directory, deleteFiles, dataFile.relativePath, puffinCache);
		for (let position = 0; position < values.length; position += 1) if (!deleted.has(String(position))) {
			const text = values[position];
			if (text === void 0) throw new Error(`json payload is missing: path=${dataFile.relativePath}, position=${position}`);
			const parsed = JSON.parse(text);
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`json payload is not an object: table=${input.table}, path=${dataFile.relativePath}, position=${position}`);
			yield Object.fromEntries(Object.entries(parsed));
		}
	}
}
// src/iceberg/retention.ts
/** コンパクションで別のパスになった入力も含め、各版が参照するデータの期限を調べる */
function partitionSnapshotsByData(versions, expiredFile) {
	const retained = [];
	const expired = [];
	for (const version of versions) if (version.dataFiles.some(expiredFile)) expired.push(version);
	else retained.push(version);
	return {
		retained,
		expired
	};
}
/** 版番号は公開ごとに 1 ずつ増える。欠番より前の版は Iceberg の snapshot-log からも外れる */
function snapshotAtTime(versions, lastUpdatedMsOf, timestampMs) {
	let expected = versions.at(-1)?.version;
	for (let index = versions.length - 1; index >= 0; index--) {
		const version = versions[index];
		if (version === void 0 || version.version !== expected) break;
		if (lastUpdatedMsOf(version) <= timestampMs) return version;
		expected = version.version - 1;
	}
}
/**
* 次のスナップショットを公開するときに、過去版を保持する版と外す版に分ける
*
* 最新の `minCount - 1` 版は、公開からの経過時間にかかわらず残す。
* `maxAgeMs` 以内の版も残す。最大期間に 0 以下を指定した場合は、期間による保持を
* 行わず、件数だけで決める。
*/
function partitionPreviousSnapshots(versions, lastUpdatedMsOf, minCount, maxAgeMs, nowMs) {
	const keepCount = Math.max(0, minCount - 1);
	const countStart = Math.max(0, versions.length - keepCount);
	const cutoff = nowMs - maxAgeMs;
	const retained = [];
	const expired = [];
	for (const [index, version] of versions.entries()) if (index >= countStart || maxAgeMs > 0 && lastUpdatedMsOf(version) >= cutoff) retained.push(version);
	else expired.push(version);
	return {
		retained,
		expired
	};
}
/** 1 時間のミリ秒。hour transform のウィンドウの幅である */
const HOUR_MS = 36e5;
/** 1 日のミリ秒。day transform のウィンドウの幅である */
const DAY_MS = 864e5;
/** 月 transform の最小のウィンドウの幅。2 月の 28 日である */
const MINIMUM_MONTH_MS = 28 * DAY_MS;
/** データの保持期間の既定値 (30 日) */
const DEFAULT_DATA_MAX_AGE_MS = 30 * DAY_MS;
/** 設定名の間違いを、既定値の指定やテーブルの設定の解除とみなさない */
function maxAgeMsOf(retention) {
	if (typeof retention !== "object" || retention === null || Array.isArray(retention)) throw new TypeError("invalid retention: expected an object");
	for (const key of Object.keys(retention)) if (key !== "maxAgeMs") throw new TypeError(`unknown option: retention.${key}`);
	const { maxAgeMs } = retention;
	if (maxAgeMs !== void 0 && (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1)) throw new RangeError(`invalid retention.maxAgeMs: expected a positive safe integer, actual=${maxAgeMs}`);
	return maxAgeMs;
}
/** ストア全体の保持期間を省略した場合は 30 日にする */
function normalizeIcebergRetention(retention = {}) {
	const maxAgeMs = maxAgeMsOf(retention);
	return {
		maxAgeMs: maxAgeMs ?? DEFAULT_DATA_MAX_AGE_MS,
		explicit: maxAgeMs !== void 0
	};
}
/** 省略時は保存済みの期間を維持する。空の設定なら個別指定を解除する */
function tableMaxAgeMsOf(store, table, saved, retention) {
	const age = retention === void 0 ? saved : maxAgeMsOf(retention);
	if (store.explicit && age !== void 0 && age > store.maxAgeMs) throw new RangeError(`invalid table retention: expected at most retention.maxAgeMs (${store.maxAgeMs}), table=${table}, actual=${age}`);
	return age;
}
/** 過去の spec も含め、保持期間が時間 transform のウィンドウの幅以上であることを確かめる */
function ensureRetentionCovers(table, specs, age) {
	for (const spec of specs) {
		const unitMs = minimumWindowMsOf(timeTransformOf(spec));
		if (unitMs !== void 0 && age < unitMs) throw new RetentionShorterThanPartitionUnitError(table, age, unitMs);
	}
}
/** 保持期間の猶予が過ぎたテーブルについて、期限切れとなるパーティションの終了時刻の上限を返す */
function expiryCutoffOf(age, clock) {
	return clock.elapsedMs < age ? void 0 : BigInt(clock.wallMs) + BigInt(clock.elapsedMs) - BigInt(age);
}
/**
* partition spec に時間 transform のフィールドが 1 つだけある場合に、その transform を返す
*
* 値 transform だけの spec と、時間 transform のフィールドを持たない spec では undefined を
* 返す。複数フィールドの spec でも、時間 transform のフィールドが 1 つだけあれば返す。
*/
function timeTransformOf(spec) {
	const timeFields = spec.filter((field) => isTimeTransformName(field.transform));
	return timeFields.length === 1 ? timeFields[0]?.transform : void 0;
}
/**
* 時間 transform のウィンドウの最小の幅 (ミリ秒) を返す
*
* 保持期間はこの幅以上でなければならない。月の長さは 28 日から 31 日まで変わるため、最小の
* 28 日を単位として扱う。時間 transform でない場合と、変換が分からない場合は undefined を
* 返す。Rust 側の `PartitionTransform::minimum_window_ms` と同じ値である。
*/
function minimumWindowMsOf(transform) {
	if (transform === "hour") return HOUR_MS;
	if (transform === "day") return DAY_MS;
	if (transform === "month") return MINIMUM_MONTH_MS;
}
/**
* 時間 transform のウィンドウの終了時刻 (次のウィンドウの開始時刻) を返す
*
* 月の長さは 28 日から 31 日まで変わるため、ウィンドウの幅を足すのではなく、UTC の暦から
* 翌月の 1 日を求める。
*/
function timeWindowEndOf(transform, startMs) {
	switch (transform) {
		case "hour": return startMs + BigInt(HOUR_MS);
		case "day": return startMs + BigInt(DAY_MS);
		case "month": {
			const start = new Date(Number(startMs));
			if (Number.isNaN(start.getTime())) return;
			return BigInt(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
		}
		default: return;
	}
}
/** partition spec とウィンドウの開始時刻から、時間 transform のウィンドウの終了時刻を返す */
function specPartitionEndOf(spec, startMs) {
	const transform = timeTransformOf(spec);
	return transform === void 0 ? void 0 : timeWindowEndOf(transform, startMs);
}
/**
* カタログのデータファイルの、時間 transform のパーティションの終了時刻を返す
*
* パスから spec ID を復元し、spec の時間 transform から終了時刻を決める。パーティションの
* 開始時刻は、カタログに記録した値を使う。記録がない古いデータファイルは、パスの名前から
* 復元する。値 transform だけの spec と、パーティションの開始時刻を復元できないファイルでは
* undefined を返す。
*/
function partitionEndOf(file, specOf) {
	const partition = parseSealedSegmentPath(file.relativePath);
	const spec = specOf(partition?.specId ?? 0);
	if (spec === void 0) return;
	const startMs = file.partitionStartMs === void 0 ? partition?.partitionStartMs : BigInt(file.partitionStartMs);
	return startMs === void 0 ? void 0 : specPartitionEndOf(spec, startMs);
}
// src/iceberg/store.ts
/** metadata.json の partition spec の 2 つが、フィールドの並びまで同じかどうかを返す */
function isSameMetadataPartitionSpec(left, right) {
	return left.length === right.length && left.every((field, index) => field.sourceId === right[index]?.sourceId && field.fieldId === right[index]?.fieldId && field.name === right[index]?.name && field.transform === right[index]?.transform);
}
/** 2 つのカラム定義の並びが、名前・型・NULL の許容まで同じかどうかを返す */
function isSameFieldDefinitions(left, right) {
	return left.length === right.length && left.every((field, index) => field.name === right[index]?.name && field.type === right[index]?.type && field.nullable === right[index]?.nullable);
}
/**
* 現在のカラム定義に対して、登録しようとしているスキーマがどう違うかを返す
*
* 同じなら `same`、末尾へのカラムの追加なら `extend`、それ以外の変更は `mismatch`
* である。追加するカラムが NULL を許容しない場合は、既存の行を埋める既定値が要る。
*/
function schemaChangeAgainst(current, fields, defaults) {
	if (isSameFieldDefinitions(current, fields)) return "same";
	if (!fieldsExtend(current, fields)) return "mismatch";
	return missingDefaultsOf(current, fields, (name) => hasDefaultValue(defaults, name)).length === 0 ? "extend" : "mismatch";
}
/**
* 低レベル Store が共有しているエンジンの登録と合わないとして返したエラーを、
* 高レベル API のエラーに変換する
*
* スキーマの不一致、partition spec の不一致、テーブル種別の不一致は、呼び出し側が
* 判別できるようそれぞれ別のクラスにする。それ以外のエラーはそのまま伝える。
*/
function registrationErrorOf(name, error) {
	if (isStoreSchemaMismatchError(error)) throw new SchemaMismatchError(name);
	if (isStorePartitionSpecMismatchError(error)) throw new PartitionSpecMismatchError(name);
	if (isStoreTableKindMismatchError(error)) throw new TableKindMismatchError(name);
	throw error;
}
/** カラム定義の並びから、テーブルのスキーマを組み立てる */
function schemaOfFieldDefinitions(fields) {
	const schema = {};
	for (const field of fields) schema[field.name] = field.nullable ? `${field.type}?` : field.type;
	return schema;
}
/**
* before と after の両方のセグメントを取得できる関数を作る
*
* 一覧の getFile は、その一覧から得たセグメントのオブジェクトだけを受け付ける。カタログの
* 新しい版には before のセグメントと after のセグメントが混ざるため、セグメントの ID から
* 元の一覧を引き直して渡す。
*/
function combinedGetFile(before, after) {
	const afterById = new Map(after.segments.map((segment) => [segment.id, segment]));
	const beforeById = new Map(before.segments.map((segment) => [segment.id, segment]));
	return (segment) => {
		const fromAfter = afterById.get(segment.id);
		if (fromAfter !== void 0) return after.getFile(fromAfter);
		const fromBefore = beforeById.get(segment.id);
		if (fromBefore !== void 0) return before.getFile(fromBefore);
		throw new Error(`unknown segment: id=${JSON.stringify(segment.id)}`);
	};
}
/** ディレクトリから既定のカタログ名を作る */
function defaultCatalogName(directory) {
	return `ake-${directory}`;
}
/** 1 MiB */
const MEBIBYTE = 1048576;
/** コンパクション後のファイルサイズの既定値 (バイト) */
const DEFAULT_COMPACTION_TARGET_BYTES = 64 * MEBIBYTE;
/** コンパクション後のファイルサイズの下限 (バイト) */
const MIN_COMPACTION_TARGET_BYTES = MEBIBYTE;
/** コンパクション後のファイルサイズの上限 (バイト) */
const MAX_COMPACTION_TARGET_BYTES = 128 * MEBIBYTE;
/** バックグラウンド処理の周期の既定値 (ミリ秒) */
const DEFAULT_BACKGROUND_TASK_INTERVAL_MS = 5e3;
/** 自動コンパクションを始めるファイル数の既定値 */
const DEFAULT_AUTO_COMPACTION_MIN_FILE_COUNT = 12;
/** ファイルをまとめるには、手動でも自動でも少なくとも 2 つ必要になる */
const COMPACTION_MIN_FILE_COUNT = 2;
/** 型検査を通さずに使う場合も、指定を無視して既定値で動かないようにする */
function validateOptions(name, options, keys) {
	if (typeof options !== "object" || options === null || Array.isArray(options)) throw new TypeError(`${name} must be an object`);
	for (const key of Object.keys(options)) if (!keys.includes(key)) throw new TypeError(`unknown option: ${name}.${key}`);
}
/** データの保持期間とは別に、通常はテーブルごとに最新版だけを残す */
function normalizeSnapshotRetention(retention = {}) {
	if (retention === false) return false;
	const { minCount = 1, maxAgeMs = 0 } = retention;
	if (!Number.isSafeInteger(minCount) || minCount < 1) throw new RangeError(`invalid snapshotRetention.minCount: expected a positive safe integer, actual=${minCount}`);
	if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0) throw new RangeError(`invalid snapshotRetention.maxAgeMs: expected a non-negative safe integer, actual=${maxAgeMs}`);
	return {
		minCount,
		maxAgeMs
	};
}
/** サポート対象外の設定でも、タイマーに渡す値の範囲は検証する */
function normalizeUnsupportedOptions(options = {}) {
	validateOptions("unsupportedOptions", options, ["backgroundTaskIntervalMs"]);
	const { backgroundTaskIntervalMs = DEFAULT_BACKGROUND_TASK_INTERVAL_MS } = options;
	if (!Number.isInteger(backgroundTaskIntervalMs) || backgroundTaskIntervalMs < 1 || backgroundTaskIntervalMs > 0x7fffffff) throw new RangeError("unsupportedOptions.backgroundTaskIntervalMs must be an integer between 1 and 2147483647");
	return { backgroundTaskIntervalMs };
}
/** 自動実行の条件と、手動と自動で共通の目標サイズを検証する */
function normalizeCompaction(compaction = {}) {
	validateOptions("compaction", compaction, [
		"automatic",
		"minFileCount",
		"targetFileSizeBytes"
	]);
	const { automatic = true, minFileCount = DEFAULT_AUTO_COMPACTION_MIN_FILE_COUNT, targetFileSizeBytes = DEFAULT_COMPACTION_TARGET_BYTES } = compaction;
	if (typeof automatic !== "boolean") throw new TypeError("compaction.automatic must be a boolean");
	if (!Number.isInteger(minFileCount) || minFileCount < COMPACTION_MIN_FILE_COUNT || minFileCount > 0xffffffff) throw new RangeError(`invalid compaction.minFileCount: expected an integer between ${COMPACTION_MIN_FILE_COUNT} and 4294967295, actual=${minFileCount}`);
	if (!Number.isSafeInteger(targetFileSizeBytes) || targetFileSizeBytes < MIN_COMPACTION_TARGET_BYTES || targetFileSizeBytes > MAX_COMPACTION_TARGET_BYTES) throw new RangeError(`compaction.targetFileSizeBytes must be between ${MIN_COMPACTION_TARGET_BYTES} and ${MAX_COMPACTION_TARGET_BYTES}`);
	return {
		automatic,
		minFileCount,
		targetFileSizeBytes
	};
}
/**
* この実行環境で開いている、カタログの読み取りロックの数
*
* ロックの名前ごとに数える。Web Locks は、同じエージェントからの要求でも、先に
* 保持しているロックの解放を待つ。同じタブで snapshot を開いたまま commit すると、
* 自分が保持している共有ロックを待ち続けるため、排他ロックを取る前にここで確かめる。
*/
const openCatalogReadLocks = /* @__PURE__ */ new Map();
/** このタブで開いている IcebergStore のカタログ名 */
const openCatalogNames = /* @__PURE__ */ new Set();
/**
* カタログの読み取りロックを取得する
*
* 取得した共有ロックの数を数え、解放する関数を返す。
*/
async function acquireCatalogReadLock(name) {
	const release = await acquireReadLock(name);
	openCatalogReadLocks.set(name, (openCatalogReadLocks.get(name) ?? 0) + 1);
	let released = false;
	return async () => {
		if (!released) {
			released = true;
			const count = (openCatalogReadLocks.get(name) ?? 1) - 1;
			if (count <= 0) openCatalogReadLocks.delete(name);
			else openCatalogReadLocks.set(name, count);
		}
		await release();
	};
}
/** この実行環境で、指定したカタログの読み取りロックを保持しているかどうか */
function hasOpenCatalogReadLock(name) {
	return (openCatalogReadLocks.get(name) ?? 0) > 0;
}
/** カタログのレコードが参照する削除ベクターのパスを返す */
function deletionVectorPathsOf(record) {
	return (record?.deleteFiles ?? []).map((file) => file.puffinRelativePath);
}
/** カタログのレコードが参照する相対パスの集合を返す */
function pathsOf(record) {
	const paths = /* @__PURE__ */ new Set();
	if (record !== void 0) {
		for (const file of record.dataFiles) paths.add(file.relativePath);
		if (record.deleteManifestPath !== void 0) paths.add(record.deleteManifestPath);
		for (const path of Object.keys(record.manifestBytesByPath ?? {})) paths.add(path);
		for (const file of record.deleteFiles ?? []) paths.add(file.puffinRelativePath);
	}
	return paths;
}
/** カタログが参照するデータファイルの相対パスを返す */
function dataPathsOf(record) {
	const paths = /* @__PURE__ */ new Set();
	for (const file of record?.dataFiles ?? []) paths.add(file.relativePath);
	return paths;
}
/**
* 別のタブがコンパクション中で、確定済みの一覧を変更できなかったかを返す
*
* Wasm から届くエラーは `Error` に変換されるため、メッセージで判別する。
*/
function isCompactionInProgress(error) {
	return error instanceof Error && error.message.includes("compaction is in progress");
}
/**
* 公開できなかった書き換えの出力を、確定済みの一覧から外して削除待ちに載せる
*
* 一覧から外すだけでは、再起動の復旧で完全なファイルとして拾い直され、次のコミットで
* 追記ファイルとして公開されて行が二重になる。別のタブがコンパクション中で一覧を
* 外せない場合も、削除待ちには載せて次の保守で回収できるようにする。
*/
async function retireFailedRewriteOutputs(catalog, store, paths) {
	if (paths.length === 0) return;
	try {
		await store.removeSealed(paths);
	} catch (error) {
		if (!isCompactionInProgress(error)) throw error;
	}
	await catalog.publishMaintenance([], /* @__PURE__ */ new Map(), new Set(paths));
}
/** カタログが参照するファイルだけを見せるストア */
var IcebergStore = class IcebergStore {
	static {}
	#store;
	#catalog;
	#directory;
	#catalogName;
	#encryption;
	#catalogLock;
	#unsupportedOptions;
	#compaction;
	#snapshotRetention;
	#retention;
	/** 期限切れに見えるが、エンジンの起動時はまだ削除しないデータ */
	startupExpiryCandidates;
	/** 既定値を補ったストア全体の保持設定 */
	get retention() {
		return { maxAgeMs: this.#retention.maxAgeMs };
	}
	/** 既定値を補ったコンパクションの設定 */
	get compaction() {
		return structuredClone(this.#compaction);
	}
	/** 既定値を補ったサポート対象外の設定 */
	get unsupportedOptions() {
		return structuredClone(this.#unsupportedOptions);
	}
	/** このストアで登録したテーブル */
	#tables = /* @__PURE__ */ new Map();
	/** スキーマを広げたが、まだカタログを新しいスキーマにしていないテーブル */
	#pendingSchemaChanges = /* @__PURE__ */ new Set();
	/** 別のタブが公開したスキーマを取り込んだが、未公開セグメントをまだ書き直していないテーブル */
	#pendingSchemaAdoptions = /* @__PURE__ */ new Set();
	/** partition spec を変えたが、まだカタログを新しい spec にしていないテーブル */
	#pendingPartitionChanges = /* @__PURE__ */ new Set();
	/**
	* 公開したファイルに置き換えたが、まだエンジンの一覧から外せていない未公開セグメントのパス
	*
	* 一覧に残したままにすると、どの版も参照していないファイルとして次の commit で再び
	* 公開され、行が二重になる。一覧から外せるまで、公開の対象から外し続ける。
	*/
	#supersededSegmentPaths = /* @__PURE__ */ new Set();
	/** 閉じていない snapshot が保持しているカタログの読み取りロックの解放関数 */
	#snapshotReleases = /* @__PURE__ */ new Set();
	/** 自動コミット、期限切れ、ファイル回収、自動コンパクションに共通のタイマー */
	#backgroundTaskTimer;
	/** 実行中のバックグラウンド処理。閉じるときはこれが終わるまで待つ */
	#backgroundTask;
	/** 閉じる処理を始めたかどうか */
	#closed = false;
	/** このタブ内で、カタログのロック取得を直列化する待ち行列 */
	#catalogQueue = Promise.resolve();
	/**
	* 自動コミットや自動コンパクションなどのバックグラウンド処理に失敗したときに呼ばれる関数
	*
	* 失敗しても次の周期で再試行するため、失敗はこの関数で知らせる。
	* 省略した場合は何もしない。
	*/
	onCommitError;
	/** 直近のバックグラウンド処理の失敗。次に成功すると undefined に戻る */
	#lastCommitError;
	/** 直近のバックグラウンド処理の失敗。まだ失敗していない場合や次に成功した場合は undefined */
	get lastCommitError() {
		return this.#lastCommitError;
	}
	constructor(store, catalog, directory, catalogName, encryption, unsupportedOptions, compaction, snapshotRetention, retention, startupExpiryCandidates) {
		this.#store = store;
		this.#catalog = catalog;
		this.#directory = directory;
		this.#catalogName = catalogName;
		this.#encryption = encryption;
		this.#catalogLock = catalogLockName(catalogName);
		this.#unsupportedOptions = unsupportedOptions;
		this.#compaction = compaction;
		this.#snapshotRetention = snapshotRetention;
		this.#retention = retention;
		this.startupExpiryCandidates = Object.freeze(startupExpiryCandidates);
	}
	/**
	* ストアとカタログを開く
	*
	* エンジンを起動する前に、カタログが参照していない Parquet を回収する。前回の
	* 公開に失敗したデータが対象である。開いた後は、一定間隔で自動的にカタログを更新する。
	*/
	static open(options) {
		return IcebergStore.#open(options, {});
	}
	/**
	* ストアとカタログを開く本体
	*
	* private なコンストラクタを呼べるように、実装はクラスの中に置く。内部設定は
	* openIcebergStoreInternal からだけ渡ってくる。
	*/
	static async #open(options, internal) {
		validateOptions("Store.open", options, [
			"directory",
			"encryption",
			"retention",
			"compaction",
			"unsupportedOptions"
		]);
		const encryption = options.encryption === void 0 ? void 0 : await importEncryptionKey(options.encryption);
		const retention = normalizeIcebergRetention(options.retention);
		const compaction = normalizeCompaction(options.compaction);
		const unsupportedOptions = normalizeUnsupportedOptions(options.unsupportedOptions);
		const snapshotRetention = normalizeSnapshotRetention(internal.snapshotRetention);
		const backgroundTasks = {
			...unsupportedOptions,
			autoCompactionMinFileCount: compaction.minFileCount,
			autoCommit: internal.autoCommit ?? true,
			autoCompaction: compaction.automatic
		};
		const catalogName = internal.catalogName ?? defaultCatalogName(options.directory);
		if (openCatalogNames.has(catalogName)) throw new Error(`store is already open in this tab: catalog=${catalogName}`);
		const lock = catalogLockName(catalogName);
		if (hasOpenCatalogReadLock(lock)) throw new SnapshotOpenError("open");
		openCatalogNames.add(catalogName);
		let release;
		try {
			release = await acquireWriteLock(lock);
		} catch (error) {
			openCatalogNames.delete(catalogName);
			throw error;
		}
		let catalog;
		let store;
		try {
			catalog = await IcebergCatalog.open(catalogName);
			await catalog.bindDirectory(options.directory);
			const tableAges = await catalog.loadTableRetention();
			for (const [table, age] of tableAges) tableMaxAgeMsOf(retention, table, age);
			await gcOrphanFiles(options.directory, catalog, catalogName, encryption);
			store = await openConfiguredStore({
				directory: options.directory,
				retention: false
			}, {
				compactionMinSegments: 0,
				keepSupersededSegments: true,
				segmentMaxBytes: compaction.targetFileSizeBytes,
				icebergCatalogName: catalogName,
				...options.encryption === void 0 ? {} : { encryption: options.encryption },
				icebergSettings: JSON.stringify({
					catalogName,
					retention,
					snapshotRetention,
					targetFileSizeBytes: compaction.targetFileSizeBytes,
					backgroundTasks
				}),
				...internal.batchIntervalMs === void 0 ? {} : { batchIntervalMs: internal.batchIntervalMs },
				...internal.initialWallOffsetMs === void 0 ? {} : { initialWallOffsetMs: internal.initialWallOffsetMs }
			});
			const icebergStore = new IcebergStore(store, catalog, options.directory, catalogName, encryption, unsupportedOptions, compaction, snapshotRetention, retention, await startupExpiryCandidatesOf(catalog, store, retention.maxAgeMs, tableAges));
			const runningStore = store;
			registerStoreInternalOperations(icebergStore, { advanceClock: (ms) => storeInternalOperations(runningStore).advanceClock(ms) });
			await icebergStore.#reclaimFiles();
			icebergStore.#startBackgroundTasks(backgroundTasks);
			return icebergStore;
		} catch (error) {
			openCatalogNames.delete(catalogName);
			try {
				await store?.close();
			} finally {
				catalog?.close();
			}
			throw error;
		} finally {
			await release?.();
		}
	}
	/**
	* テーブルを開く。スキーマは commit 時のメタデータの組み立てに使う
	*
	* 同じ名前を JSON テーブルとして登録済みの場合は、スキーマの照合より先に
	* [`TableKindMismatchError`] にする。このタブの登録、カタログの metadata.json から
	* 判定した種別、共有しているエンジンの登録のどれかが別の種別であれば拒否する。
	* エンジンとカタログの登録は変更しない。
	*
	* 未公開のスキーマ変更がある間は、前の登録で指定した既定値を引き継ぐ。既定値を省略して
	* 登録し直しても、commit 時に未公開のセグメントを新しいスキーマで書き直すための既定値は
	* 失われない。
	*/
	openTable(name, schema, options = {}) {
		return this.#withTableRetention(name, options.retention, (age) => this.#openTable(name, schema, age, options.partition, options.defaults));
	}
	async #openTable(name, schema, age, partitionSpec, columnDefaults) {
		const fields = fieldsOf(schema);
		const partition = normalizePartition(partitionSpec);
		validatePartition(partition, fields);
		const defaults = this.#defaultsWithPendingChange(name, defaultsOf(fields, columnDefaults));
		const registered = this.#tables.get(name);
		if (registered !== void 0 && registered.kind !== "scalar") throw new TableKindMismatchError(name);
		const record = await this.#catalog.load(name);
		this.#ensureCatalogKind(name, record, "scalar");
		const change = await this.#schemaChangeOf(registered, record, fields, defaults);
		if (change === "mismatch") throw new SchemaMismatchError(name);
		const partitions = await this.#partitionHistoryFor(name, partition, fields);
		ensureRetentionCovers(name, partitions.specs, age);
		const registration = await this.#store.tableWithRegistration(name, schema, {
			defaults,
			partition,
			partitions: partitions.specs,
			defaultSpecId: partitions.currentSpecId
		}).catch((error) => registrationErrorOf(name, error));
		this.#tables.set(name, {
			kind: "scalar",
			schema,
			defaults,
			partitions
		});
		if (change === "extend" || registration.extended) this.#pendingSchemaChanges.add(name);
		return registration.table;
	}
	/**
	* JSON テーブルを開く。VARIANT は Iceberg v3 の variant として書き出す
	*
	* 同じ名前をスカラーカラムのテーブルとして登録済みの場合は、スキーマの照合より先に
	* [`TableKindMismatchError`] にする。このタブの登録、カタログの metadata.json から
	* 判定した種別、共有しているエンジンの登録のどれかが別の種別であれば拒否する。
	* エンジンとカタログの登録は変更しない。
	*
	* `partition` には時間 transform だけを指定できる。省略した場合は既定の `hour` になる。
	* 値 transform は、VARIANT の payload や型付きのカラムをパーティションのソースに
	* できないため受け付けない。
	*
	* 保持期間がパーティションの時間幅より短い場合は [`RetentionShorterThanPartitionUnitError`] にする。
	*/
	openJsonTable(name, schema, options = {}) {
		return this.#withTableRetention(name, options.retention, (age) => this.#openJsonTable(name, schema, age, options.partition));
	}
	async #openJsonTable(name, schema, age, partitionSpec) {
		const registered = this.#tables.get(name);
		if (registered !== void 0 && registered.kind !== "json") throw new TableKindMismatchError(name);
		const partition = normalizePartition(partitionSpec);
		if (!isSingleTimePartition(partition)) throw new RangeError(`value partition is not supported for json tables: partition=${JSON.stringify(partition)}`);
		const record = await this.#catalog.load(name);
		this.#ensureCatalogKind(name, record, "json");
		await this.#ensureSchemaMatches(name, record, fieldsForJson(schema));
		this.#ensureShreddingMatches(name, record, schema);
		if (registered !== void 0 && jsonTableSchemaDefinitionOf(registered.schema) !== jsonTableSchemaDefinitionOf(schema)) throw new SchemaMismatchError(name);
		const partitions = await this.#partitionHistoryFor(name, partition, []);
		if (partitions.specs.length !== 1) throw new PartitionSpecMismatchError(name);
		ensureRetentionCovers(name, partitions.specs, age);
		const table = await this.#store.jsonTable(name, schema, { partition }).catch((error) => registrationErrorOf(name, error));
		this.#tables.set(name, {
			kind: "json",
			schema,
			partitions
		});
		return table;
	}
	/**
	* テーブルの partition spec を変更する
	*
	* 履歴に同じ spec が無ければ末尾へ追加し、あればその spec へ切り替えて、現在の
	* spec の ID を返す。以降の行の追加は現在の spec で行う。開いているセグメントは先に
	* 確定する。既存のデータファイルは作成時の spec ID のまま読めるため、変更後の
	* スナップショットでも古い spec の行を読める。
	*
	* カタログの metadata.json は、次の commit で新しい spec の履歴に更新する。変更だけを
	* 行った場合は、データファイルが変わらなくても新しい版を公開する。
	*
	* エンジンはタブ間で共有される。別のタブが spec を変更してまだ公開していない場合、
	* このメソッドはエンジンを変更せずに [`PartitionSpecMismatchError`] にする。変更を
	* 重ねると、このタブが公開しない spec がエンジンに残り、以後の commit が spec ID と
	* パスの食い違いで失敗するためである。
	*
	* このストアの `snapshot()` を開いたまま呼ぶと、書き込みロックを待たずに
	* [`SnapshotOpenError`] になる。スナップショットを閉じてから呼ぶこと。
	*
	* 値 transform だけのパーティションは、時間では期限切れにならない。
	* JSON テーブルではパーティションを変更できない。
	*/
	async alterPartition(name, partition) {
		const initial = this.#tables.get(name);
		if (initial === void 0) throw new RangeError(`unknown table: name=${name}`);
		const current = normalizePartition(partition);
		if (initial.kind !== "scalar") throw new RangeError(`json tables do not support partition evolution: table=${name}`);
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("alter partition");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			await this.#refreshPartitionHistory(name);
			const registered = this.#tables.get(name);
			if (registered === void 0 || registered.kind !== "scalar") throw new PartitionSpecMismatchError(name);
			validatePartition(current, fieldsOf(registered.schema));
			const tableAges = await this.#catalog.loadTableRetention();
			ensureRetentionCovers(name, [current], tableAges.get(name) ?? this.#retention.maxAgeMs);
			await this.#ensureEnginePartitionHistory(name, registered.partitions);
			const previousSpecId = registered.partitions.currentSpecId;
			const specId = await this.#store.alterPartition(name, current);
			const history = await this.#store.partitionSpecs(name);
			const previousSpecs = registered.partitions.specs;
			const appended = history.specs.length === previousSpecs.length + 1;
			if (history.currentSpecId !== specId || history.specs.length > previousSpecs.length + 1 || !previousSpecs.every((spec, index) => isSamePartitionDefinition(spec, history.specs[index] ?? [])) || appended && !isSamePartitionDefinition(history.specs.at(-1) ?? [], current)) throw new Error(`engine changed the partition spec history unexpectedly: table=${name} specId=${specId} specs=${JSON.stringify(history.specs)}`);
			this.#tables.set(name, {
				kind: "scalar",
				schema: registered.schema,
				defaults: registered.defaults,
				partitions: history
			});
			if (specId !== previousSpecId) this.#pendingPartitionChanges.add(name);
			return specId;
		} finally {
			await release();
		}
	}
	/**
	* 共有しているエンジンの partition spec の履歴が、カタログから読み直した履歴と
	* 一致することを、エンジンを変更する前に確かめる
	*
	* エンジンはタブ間で共有される。別のタブが spec を変更してまだ公開していない場合、
	* エンジンの履歴はこのタブが記録している履歴より長い。その状態でこのタブが変更を
	* 重ねると、エンジンへ追加した spec がこのタブからは公開されず、孤立した spec が
	* 残る。以後はどのタブの commit も、セグメントのパスの spec ID を metadata.json の
	* 履歴で説明できずに失敗する。変更の前に拒否し、孤立した spec を残さない。
	*
	* 履歴の長さと定義だけでなく、現在の spec ID も比べる。別のタブが、まだ公開して
	* いないまま履歴にある spec へ切り替えている場合 (A→B→A)、履歴の長さは変わらない。
	* それを見落とすと、このタブは現在の spec を変えたつもりでエンジンに残った別の spec の
	* まま commit し、metadata.json の default-spec-id が新しい行の spec と食い違う。
	*/
	async #ensureEnginePartitionHistory(name, expected) {
		const engine = await this.#store.partitionSpecs(name);
		if (engine.specs.length !== expected.specs.length) throw new PartitionSpecMismatchError(name);
		if (engine.currentSpecId !== expected.currentSpecId) throw new PartitionSpecMismatchError(name);
		for (const [index, actual] of engine.specs.entries()) {
			const wanted = expected.specs[index];
			if (wanted === void 0 || !isSamePartitionDefinition(actual, wanted)) throw new PartitionSpecMismatchError(name);
		}
	}
	/**
	* カタログのロックの取得を、このタブ内で直列化する
	*
	* 読み取りと書き込みの要求が同じタブから交差すると、Web Locks の待ち行列で自分自身の
	* 共有ロックを待ち続けることがある。取得の手順だけを直列化して防ぐ。
	*/
	async #withCatalogLockStep(step) {
		const previous = this.#catalogQueue;
		const { promise, resolve } = Promise.withResolvers();
		this.#catalogQueue = (async () => {
			await previous;
			await promise;
		})();
		await previous;
		try {
			return await step();
		} finally {
			resolve();
		}
	}
	/** カタログに登録されているテーブルの名前を返す */
	async tables() {
		const release = await this.#withCatalogLockStep(() => acquireCatalogReadLock(this.#catalogLock));
		try {
			return await this.#catalog.listTables();
		} finally {
			await release();
		}
	}
	/** カタログに保持している、指定したテーブルのバージョンを古い順に返す */
	async #snapshotVersions(table) {
		const release = await this.#withCatalogLockStep(() => acquireCatalogReadLock(this.#catalogLock));
		try {
			return (await this.#catalog.listVersions(table)).map((record) => record.version);
		} finally {
			await release();
		}
	}
	/** 行を保存できずに捨てたときに呼ばれる関数 */
	get onDropped() {
		return this.#store.onDropped;
	}
	set onDropped(handler) {
		this.#store.onDropped = handler;
	}
	/** ストレージの I/O に失敗したときに呼ばれる関数 */
	get onStorageError() {
		return this.#store.onStorageError;
	}
	set onStorageError(handler) {
		this.#store.onStorageError = handler;
	}
	/** 保存できずに捨てた行数の合計 */
	get droppedRows() {
		return this.#store.droppedRows;
	}
	/** ストレージが永続化されているかどうかと、容量の見積もりを取得する */
	static storageStatus() {
		return Store.storageStatus();
	}
	/**
	* 全テーブルの公開済みの最新版を、新しいディレクトリへ暗号化して複製する。
	*
	* 全タブでストアを閉じてから実行する。移行元は変更も削除もしない。
	* 途中で失敗した場合は、別の未使用の名前でやり直す。破棄してよいのは、この呼び出しが
	* 新しく作った移行先だけであり、既存の移行先を無条件に破棄してはならない。
	*/
	static async copyEncrypted(source, destination) {
		validateOptions("Store.copyEncrypted.source", source, ["directory", "encryption"]);
		validateOptions("Store.copyEncrypted.destination", destination, ["directory", "encryption"]);
		const from = source.directory;
		const to = destination.directory;
		validateName("directory", from);
		validateName("directory", to);
		if (from === to) throw new RangeError("source and destination directories must differ");
		const [key, previousKey] = await Promise.all([importEncryptionKey(destination.encryption), source.encryption === void 0 ? void 0 : importEncryptionKey(source.encryption)]);
		await copyEncryptedStore({
			directory: from,
			catalogName: defaultCatalogName(from),
			key: previousKey
		}, {
			directory: to,
			catalogName: defaultCatalogName(to),
			key
		});
	}
	/** ストアとカタログを破棄する */
	static destroy(directory) {
		return destroyIcebergStorage(directory, defaultCatalogName(directory));
	}
	/** 前の周期が終わっていない場合やスナップショットを読んでいる間は、次の周期に回す */
	#startBackgroundTasks(settings) {
		this.#backgroundTaskTimer = setInterval(() => {
			if (!this.#closed && this.#backgroundTask === void 0 && !hasOpenCatalogReadLock(this.#catalogLock)) this.#backgroundTask = this.#runBackgroundTasks(settings);
		}, settings.backgroundTaskIntervalMs);
	}
	/** 公開と回収を済ませてから、公開済みのファイルをまとめる */
	async #runBackgroundTasks(settings) {
		try {
			await (settings.autoCommit ? this.commit() : this.#runRetention());
			if (settings.autoCompaction && !this.#closed) await this.#maybeCompact(settings.autoCompactionMinFileCount);
			this.#lastCommitError = void 0;
		} catch (error) {
			if (error instanceof SnapshotOpenError) return;
			this.#reportCommitError(error);
		} finally {
			this.#backgroundTask = void 0;
		}
	}
	/** バックグラウンド処理の失敗を利用者へ知らせる */
	#reportCommitError(error) {
		const failure = error instanceof Error ? error : new Error(String(error));
		this.#lastCommitError = failure;
		const handler = this.onCommitError;
		if (handler === void 0) return;
		try {
			handler(failure);
		} catch {}
	}
	/** 現行のカタログに十分なファイルがあるテーブルがあれば、コンパクションを試す */
	async #maybeCompact(minFileCount) {
		for (const table of this.#tables.keys()) {
			const record = await this.#catalog.load(table);
			if (this.#closed) return;
			if (record !== void 0 && record.dataFiles.length >= minFileCount) {
				await this.#runCompaction(false, minFileCount);
				return;
			}
		}
	}
	/**
	* 登録したテーブルのカタログレコードを読み込む
	*
	* バージョンを指定した場合は、保持しているそのバージョンのスナップショットを読む。
	*/
	async #loadRecords(version) {
		const records = /* @__PURE__ */ new Map();
		if (version === void 0) {
			for (const table of this.#tables.keys()) {
				const record = await this.#catalog.load(table);
				if (record !== void 0) records.set(table, record);
			}
			return records;
		}
		const versionsByTable = /* @__PURE__ */ new Map();
		let newestVersion = 0;
		for (const table of this.#tables.keys()) {
			const versions = await this.#catalog.listVersions(table);
			versionsByTable.set(table, versions);
			const newest = versions.at(-1);
			if (newest !== void 0) newestVersion = Math.max(newestVersion, newest.version);
		}
		if (version > newestVersion) throw new SnapshotVersionNotFoundError(version);
		for (const [table, versions] of versionsByTable) {
			const record = recordAtVersion(versions, version);
			if (record !== void 0) records.set(table, record);
		}
		return records;
	}
	/**
	* 指定した時刻以前の最新のカタログレコードを読み込む
	*
	* テーブルごとに snapshot-log の範囲で、指定した時刻以前の最も新しい版を選ぶ。
	* その時刻より後に作られたテーブルや、該当する履歴が失効したテーブルは含まれない。
	*/
	async #loadRecordsAt(timestampMs) {
		const records = /* @__PURE__ */ new Map();
		for (const table of this.#tables.keys()) {
			const found = snapshotAtTime(await this.#catalog.listVersions(table), lastUpdatedMsOf, timestampMs);
			if (found !== void 0) records.set(table, found);
		}
		return records;
	}
	/** カタログが参照するすべての相対パスを返す */
	#visiblePathsOf(records) {
		const paths = /* @__PURE__ */ new Set();
		for (const record of records.values()) for (const path of pathsOf(record)) paths.add(path);
		return paths;
	}
	/**
	* カタログの metadata.json から判定した種別が、登録しようとしている種別と
	* 違う場合に [`TableKindMismatchError`] にする
	*
	* レコードが無い場合と、metadata.json から種別を判定できない場合は何もしない。
	* 種別を判定できない場合も、従来どおりスキーマの照合で不一致を検出する。
	*/
	#ensureCatalogKind(name, record, kind) {
		if (record === void 0) return;
		const catalogKind = tableKindOfMetadata(record.metadataBytes);
		if (catalogKind !== void 0 && catalogKind !== kind) throw new TableKindMismatchError(name);
	}
	/**
	* カタログとこのタブの登録に対して、登録しようとしているスキーマがどう違うかを返す
	*
	* 同じなら `same`、末尾へのカラムの追加なら `extend`、それ以外の変更は `mismatch`
	* である。
	*
	* カタログにレコードが無い (一度も commit していない) テーブルでも、このタブが
	* 登録しているスキーマから広げる場合は `extend` にする。`openTable()` はスキーマを
	* 広げる前に旧スキーマのセグメントを確定させるため、`extend` にしないと、旧スキーマの
	* データファイルが新しい metadata.json に載り、`read()` が追加したカラムを
	* 見つけられなくなる。
	*/
	async #schemaChangeOf(registered, record, fields, defaults) {
		const registeredChange = registered === void 0 ? "same" : schemaChangeAgainst(fieldsOf(registered.schema), fields, defaults);
		if (registeredChange === "mismatch") return "mismatch";
		if (record === void 0) return registeredChange;
		if (await matchesIcebergSchema(record, fields)) return "same";
		const current = userFieldsOfMetadata(record.metadataBytes);
		if (current === void 0) return "mismatch";
		const catalogChange = schemaChangeAgainst(current, fields, defaults);
		return catalogChange === "same" ? "mismatch" : catalogChange;
	}
	/**
	* 未公開のスキーマ変更がある間は、前に登録した既定値を引き継ぐ
	*
	* 同じスキーマで既定値を省略して登録し直すと、このタブの登録の既定値が空になり、
	* commit 時に未公開のセグメントを新しいスキーマで書き直すとき、NULL を許容しない
	* 追加カラムを埋められずに `UnexpectedNull` で失敗し続ける。書き直しが済むまでは、
	* 前に登録した既定値で補う。
	*
	* 今回の登録で明示した既定値を優先する。以前の既定値は、新しい既定値が無いカラムだけを
	* 埋める。
	*/
	#defaultsWithPendingChange(name, defaults) {
		if (!this.#pendingSchemaChanges.has(name) && !this.#pendingSchemaAdoptions.has(name)) return defaults;
		const registered = this.#tables.get(name);
		if (registered === void 0 || registered.kind !== "scalar") return defaults;
		return mergeDefaults(registered.defaults, defaults);
	}
	/**
	* カタログに保存しているスキーマと、登録しようとしているスキーマが同じかどうかを確かめる
	*
	* Iceberg のスキーマは field ID でカラムを識別する。違うスキーマで登録し直すと、
	* 同じ field ID が別のカラムを指すことになり、過去のデータを誤って読む。
	*/
	async #ensureSchemaMatches(name, record, fields) {
		if (record === void 0) return;
		if (!await matchesIcebergSchema(record, fields)) throw new SchemaMismatchError(name);
	}
	/**
	* カタログに記録した shredding の構成と、登録しようとしている構成が同じか確かめる
	*
	* 構成が変わると、既存ファイルの `typed_value` の持ち方が新しく書くファイルと食い違う。
	*/
	#ensureShreddingMatches(name, record, schema) {
		if (record === void 0) return;
		const recorded = shreddedColumnsOf(record.metadataBytes);
		const requested = [...jsonShreddedKeysOf(schema, jsonColumnsOf(schema))];
		if (recorded === void 0) {
			if (requested.length > 0) throw new SchemaMismatchError(name);
			return;
		}
		if (recorded.length !== requested.length || recorded.some((key) => !requested.includes(key))) throw new SchemaMismatchError(name);
	}
	/**
	* カタログの metadata.json の partition spec の履歴を、指定したカラム定義と突き合わせて読む
	*
	* 履歴のすべての spec がカラム定義と整合し、記録した field ID と名前が、履歴全体で
	* 組み立て直した spec と一致することを確かめる。一致しないと、field ID と名前の対応が
	* 変わって古いデータファイルを誤って読むため、[`PartitionSpecMismatchError`] にする。
	*/
	#catalogPartitionHistoryOf(name, record, fields) {
		const history = partitionHistoryOfMetadata(record.metadataBytes);
		if (history === void 0) throw new PartitionSpecMismatchError(name);
		try {
			for (const spec of history.specs) validatePartition(spec, fields);
		} catch {
			throw new PartitionSpecMismatchError(name);
		}
		const recorded = partitionSpecsOfMetadata(record.metadataBytes);
		if (recorded === void 0 || recorded.length !== history.specs.length) throw new PartitionSpecMismatchError(name);
		const expected = expectedPartitionSpecs(history.specs, fields);
		for (const [index, actual] of recorded.entries()) {
			const expectedSpec = expected[index];
			if (expectedSpec === void 0 || !isSameMetadataPartitionSpec(actual, expectedSpec)) throw new PartitionSpecMismatchError(name);
		}
		return history;
	}
	/**
	* テーブルの partition spec の履歴を決める
	*
	* 登録済みのテーブルは、このストアが保持している履歴を使う。まだ登録していない場合は
	* カタログの metadata.json から履歴を読む。どちらの場合も、登録しようとしている現在の
	* spec が履歴の現在の spec と同じでなければ、[`PartitionSpecMismatchError`] にする。
	* spec を変えるときは `alterPartition` を使う。
	*/
	async #partitionHistoryFor(name, partition, fields) {
		const registered = this.#tables.get(name);
		if (registered !== void 0) {
			const history = registered.partitions;
			if (!isSamePartitionDefinition(currentPartitionOf(history), partition)) throw new PartitionSpecMismatchError(name);
			return history;
		}
		const record = await this.#catalog.load(name);
		if (record === void 0) return partitionHistoryOf(partition);
		const history = this.#catalogPartitionHistoryOf(name, record, fields);
		if (!isSamePartitionDefinition(currentPartitionOf(history), partition)) throw new PartitionSpecMismatchError(name);
		return history;
	}
	/**
	* 登録しているすべてのテーブルの spec 履歴を、カタログの最新の metadata から読み直す
	*
	* 同じストアを別のタブが開き、partition spec を変更して公開している場合、このタブの
	* メモリ上の履歴は古い。古い履歴のまま commit すると、新しい spec のパスを説明できず、
	* commit が恒久的に失敗する。公開の直前にカタログと突き合わせる。
	*/
	async #refreshPartitionHistories() {
		for (const table of this.#tables.keys()) await this.#refreshPartitionHistory(table);
	}
	/**
	* テーブル 1 つ分の spec 履歴を、カタログの最新の metadata から読み直す
	*
	* メモリ上の履歴とカタログの履歴は、先頭から一致しなければならない。どちらかが長い場合は、
	* 長いほうを使う。カタログが長ければ別のタブが公開した spec であり、メモリが長ければこの
	* タブがまだ公開していない変更である。同じ長さの場合、このタブにまだ公開していない spec の
	* 変更があればメモリ上の現在の spec を、無ければカタログの現在の spec を優先する。先頭が
	* 食い違う場合と、カタログの spec を組み立て直した結果が記録と違う場合は、
	* [`PartitionSpecMismatchError`] にする。
	*/
	async #refreshPartitionHistory(name) {
		const registered = this.#tables.get(name);
		if (registered === void 0) return;
		const record = await this.#catalog.load(name);
		if (record === void 0) return;
		let fields;
		let adoptedSchema;
		if (registered.kind === "scalar") {
			const memoryFields = fieldsOf(registered.schema);
			const catalogFields = userFieldsOfMetadata(record.metadataBytes);
			if (catalogFields === void 0 || isSameFieldDefinitions(memoryFields, catalogFields)) fields = memoryFields;
			else if (fieldsExtend(memoryFields, catalogFields)) {
				fields = catalogFields;
				adoptedSchema = schemaOfFieldDefinitions(catalogFields);
			} else if (fieldsExtend(catalogFields, memoryFields)) fields = memoryFields;
			else throw new PartitionSpecMismatchError(name);
		} else fields = [];
		const catalogHistory = this.#catalogPartitionHistoryOf(name, record, fields);
		const memory = registered.partitions;
		const common = Math.min(memory.specs.length, catalogHistory.specs.length);
		for (let index = 0; index < common; index += 1) {
			const left = memory.specs[index];
			const right = catalogHistory.specs[index];
			if (left === void 0 || right === void 0 || !isSamePartitionDefinition(left, right)) throw new PartitionSpecMismatchError(name);
		}
		const pending = this.#pendingPartitionChanges.has(name);
		const specs = catalogHistory.specs.length > memory.specs.length ? catalogHistory.specs : memory.specs;
		const currentSpecId = pending || memory.specs.length > catalogHistory.specs.length ? memory.currentSpecId : catalogHistory.currentSpecId;
		if (specs !== memory.specs || currentSpecId !== memory.currentSpecId || adoptedSchema !== void 0) {
			if (registered.kind === "scalar" && adoptedSchema !== void 0) {
				this.#tables.set(name, {
					kind: "scalar",
					schema: adoptedSchema,
					defaults: registered.defaults,
					partitions: {
						specs,
						currentSpecId
					}
				});
				this.#pendingSchemaAdoptions.add(name);
			} else this.#tables.set(name, {
				...registered,
				partitions: {
					specs,
					currentSpecId
				}
			});
			if (registered.kind === "scalar") this.#store.synchronizeTable(name, fields, specs, currentSpecId);
		}
	}
	/** 期限切れの判定やパーティション変更と競合しないように、登録に成功したときだけ期間を保存する */
	async #withTableRetention(name, retention, open) {
		let release;
		if (retention !== void 0) release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("change table retention");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			const ages = await this.#catalog.loadTableRetention();
			const saved = ages.get(name);
			const age = tableMaxAgeMsOf(this.#retention, name, saved, retention);
			const effectiveAge = age ?? this.#retention.maxAgeMs;
			if (age === saved) return await open(effectiveAge);
			await this.#refreshPartitionHistory(name);
			const table = await open(effectiveAge);
			if (this.#tables.get(name)?.kind === "scalar") ensureRetentionCovers(name, (await this.#store.partitionSpecs(name)).specs, effectiveAge);
			if (age === void 0) ages.delete(name);
			else ages.set(name, age);
			await this.#catalog.saveTableRetention(ages);
			return table;
		} finally {
			await release?.();
		}
	}
	/** テーブル 1 つ分のカタログのデータファイルを、新しいスキーマで書き直す */
	async #rewriteTableSchema(table, record, schema, defaults, rewrittenPaths, outputPaths) {
		if (record.dataFiles.length === 0) return;
		const lineage = lineageOf(record, table);
		const partitions = /* @__PURE__ */ new Map();
		for (const file of record.dataFiles) {
			const separator = file.relativePath.lastIndexOf("/");
			const key = file.relativePath.slice(0, separator);
			const paths = partitions.get(key) ?? [];
			paths.push(file.relativePath);
			partitions.set(key, paths);
		}
		for (const paths of partitions.values()) {
			const result = await this.#store.rewriteSegments(table, paths, fieldsOf(schema), defaults, lineage);
			if (result.compacted === 0 || result.path === void 0) throw new Error(`cannot rewrite a table for a schema change: table=${table}`);
			outputPaths.add(result.path);
			for (const path of paths) rewrittenPaths.add(path);
		}
	}
	/**
	* テーブル 1 つ分の未公開のセグメントを、新しいスキーマで書き直す
	*
	* カタログのどの版も参照していないセグメントは、どのタブが書いたものでも、スキーマを
	* 広げて公開する前に新しいスキーマで書き直す。そのまま公開すると、古いスキーマの Parquet
	* が新しいスキーマの metadata.json に載り、`read()` がカラムを見つけられずに失敗する。
	*
	* 未公開のセグメントは行リネージを持たない。書き直すときは来歴を渡さず、出力の行 ID は
	* metadata.json の組み立てで新しいファイルとして割り当てる。
	*
	* カタログの現在の版に含まれるファイルと連番が重なるセグメントは、公開に失敗した書き換えの
	* 出力である。書き直すと行が二重になるため対象外にし、公開の直前に行う整理に任せる。
	*/
	async #rewriteUnpublishedSegments(table, snapshot, retainedPaths, currentDataPaths, schema, defaults, rewrittenPaths, outputPaths) {
		const currentSegments = snapshot.segments.filter((segment) => segment.table === table && currentDataPaths.has(segment.path));
		const partitions = /* @__PURE__ */ new Map();
		for (const segment of snapshot.segments) if (segment.table === table && !retainedPaths.has(segment.path) && !this.#supersededSegmentPaths.has(segment.path) && !currentSegments.some((current) => rangesOverlap(current, segment))) {
			const separator = segment.path.lastIndexOf("/");
			const key = segment.path.slice(0, separator);
			const paths = partitions.get(key) ?? [];
			paths.push(segment.path);
			partitions.set(key, paths);
		}
		for (const paths of partitions.values()) {
			const result = await this.#store.rewriteSegments(table, paths, fieldsOf(schema), defaults);
			if (result.compacted === 0 || result.path === void 0) throw new Error(`cannot rewrite an unpublished segment for a schema change: table=${table}, paths=${JSON.stringify(paths)}; register the table with the extended schema and its defaults before committing`);
			outputPaths.add(result.path);
			for (const path of paths) rewrittenPaths.add(path);
		}
	}
	/**
	* スキーマを広げたテーブルのファイルを、新しいスキーマで書き直す
	*
	* カタログのデータファイルは、このタブがスキーマを広げたときに限り書き直す。未公開の
	* セグメントは、このタブが書いたものかどうかによらず、すべて新しいスキーマで書き直す。
	*
	* 公開はしない。呼び出し側が、返したスナップショットを閉じる。
	*/
	async #rewriteSchemas() {
		const before = await this.#store.snapshotWithoutLease();
		let after;
		const catalogOutputPaths = /* @__PURE__ */ new Set();
		const unpublishedOutputPaths = /* @__PURE__ */ new Set();
		try {
			const previousRecords = await this.#loadRecords();
			const retainedPaths = await this.#retainedPathsOf();
			const currentDataPaths = /* @__PURE__ */ new Set();
			for (const record of previousRecords.values()) for (const path of dataPathsOf(record)) currentDataPaths.add(path);
			const rewrittenPaths = /* @__PURE__ */ new Set();
			for (const table of this.#pendingSchemaChanges) {
				const record = previousRecords.get(table);
				const registered = this.#tables.get(table);
				if (record !== void 0 && registered?.kind === "scalar") await this.#rewriteTableSchema(table, record, registered.schema, registered.defaults, rewrittenPaths, catalogOutputPaths);
			}
			const rewrittenUnpublishedPaths = /* @__PURE__ */ new Set();
			const pending = /* @__PURE__ */ new Set([...this.#pendingSchemaChanges, ...this.#pendingSchemaAdoptions]);
			for (const table of pending) {
				const registered = this.#tables.get(table);
				if (registered?.kind === "scalar") await this.#rewriteUnpublishedSegments(table, before, retainedPaths, currentDataPaths, registered.schema, registered.defaults, rewrittenUnpublishedPaths, unpublishedOutputPaths);
			}
			after = await this.#store.snapshotWithoutLease();
			const outputs = after.segments.filter((segment) => catalogOutputPaths.has(segment.path));
			const unpublishedOutputs = after.segments.filter((segment) => unpublishedOutputPaths.has(segment.path));
			const replaced = before.segments.filter((input) => currentDataPaths.has(input.path) && rewrittenPaths.has(input.path));
			const replacedUnpublished = before.segments.filter((input) => rewrittenUnpublishedPaths.has(input.path));
			return {
				previousRecords,
				before,
				after,
				outputs,
				replaced,
				unpublishedOutputs,
				replacedUnpublished
			};
		} catch (error) {
			await after?.close();
			await retireFailedRewriteOutputs(this.#catalog, this.#store, [...catalogOutputPaths, ...unpublishedOutputPaths]);
			await before.close();
			throw error;
		}
	}
	/**
	* スキーマを広げたテーブルの既存ファイルを、新しいスキーマで書き直して公開する
	*
	* 現在のスナップショットのファイルがすべて新しいスキーマになるよう、カタログのデータ
	* ファイルと未公開のセグメントをすべて書き直す。元のカタログのファイルは、過去の版が
	* 参照しなくなるまで残す。
	*/
	async #rewriteSchemasAndPublish() {
		const rewrite = await this.#rewriteSchemas();
		try {
			const currentPaths = /* @__PURE__ */ new Set();
			for (const record of rewrite.previousRecords.values()) for (const path of pathsOf(record)) currentPaths.add(path);
			const replacedIds = new Set(rewrite.replaced.map((segment) => segment.id));
			const catalogSegments = [
				...rewrite.before.segments.filter((segment) => currentPaths.has(segment.path) && !replacedIds.has(segment.id)),
				...rewrite.outputs,
				...rewrite.unpublishedOutputs
			];
			let published;
			try {
				published = await this.#publishCompaction(rewrite.previousRecords, combinedGetFile(rewrite.before, rewrite.after), catalogSegments, rewrite.outputs, rewrite.replaced, new Set(rewrite.replacedUnpublished.map((segment) => segment.path)));
			} catch (error) {
				await retireFailedRewriteOutputs(this.#catalog, this.#store, rewrite.unpublishedOutputs.map((segment) => segment.path));
				throw error;
			}
			await this.#finalizeSupersededSegments(rewrite.replacedUnpublished.map((segment) => segment.path));
			return published;
		} finally {
			await rewrite.after.close();
			await rewrite.before.close();
		}
	}
	/**
	* 公開したファイルに置き換えた未公開のセグメントを、エンジンの一覧から外して削除する
	*
	* 削除待ちへの登録は、公開と同じカタログのトランザクションで済んでいる。ここでは
	* 一覧から外して削除を依頼し、パスを控え続けるのを止める。
	*
	* 一覧から外せたことを確かめるまで、パスを控えておく。外せないまま次の公開へ進むと、
	* どのカタログの版も参照していないセグメントとして再び公開され、行が二重になる。
	*/
	async #finalizeSupersededSegments(paths) {
		for (const path of paths) this.#supersededSegmentPaths.add(path);
		if (this.#supersededSegmentPaths.size === 0) return;
		const pending = [...this.#supersededSegmentPaths];
		await this.#store.finalize(pending);
		for (const path of pending) this.#supersededSegmentPaths.delete(path);
	}
	/**
	* カタログの書き込みロックの下で、新しい版、期限切れの版、削除待ちを原子的に更新する
	*
	* `publications` は、このストアが持つ spec の履歴で組み立てたものだけを渡す。公開できた
	* テーブルは、まだ公開していなかった spec の変更もこの版に書かれているため、変更を
	* 完了したものとして扱う。
	*/
	async #publishAndExpire(publications, unusedPaths = /* @__PURE__ */ new Set()) {
		const records = publications.map(({ record }) => record);
		const expiredVersions = /* @__PURE__ */ new Map();
		const candidates = new Set(unusedPaths);
		for (const { record, expired } of publications) if (expired.length > 0) {
			expiredVersions.set(record.table, expired.map((version) => version.version));
			for (const version of expired) {
				for (const file of version.dataFiles) candidates.add(file.relativePath);
				for (const path of deletionVectorPathsOf(version)) candidates.add(path);
			}
		}
		if (candidates.size > 0) {
			const keepFiles = (record) => {
				for (const file of record.dataFiles) candidates.delete(file.relativePath);
				for (const path of deletionVectorPathsOf(record)) candidates.delete(path);
			};
			const published = /* @__PURE__ */ new Set();
			for (const { record, retained } of publications) {
				published.add(record.table);
				keepFiles(record);
				for (const version of retained) keepFiles(version);
			}
			for (const table of await this.#catalog.listTables()) if (!published.has(table)) for (const version of await this.#catalog.listVersions(table)) keepFiles(version);
		}
		if (records.length > 0 || candidates.size > 0) await this.#catalog.publishMaintenance(records, expiredVersions, candidates);
		for (const record of records) this.#pendingPartitionChanges.delete(record.table);
	}
	/** 期限切れパーティションを新しい Iceberg スナップショットから外す */
	async #expireData() {
		const ages = await this.#catalog.loadTableRetention();
		const { maxAgeMs } = this.#retention;
		const clock = await this.#store.maintenanceClock();
		if (clock.elapsedMs < maxAgeMs && ![...ages.values()].some((age) => clock.elapsedMs >= age)) return;
		const currents = /* @__PURE__ */ new Map();
		const histories = /* @__PURE__ */ new Map();
		for (const table of await this.#catalog.listTables()) {
			const current = await this.#catalog.load(table);
			currents.set(table, current);
			histories.set(table, this.#tables.get(table)?.partitions ?? (current === void 0 ? void 0 : partitionHistoryOfMetadata(current.metadataBytes)));
		}
		const specOf = (table, specId) => histories.get(table)?.specs[specId];
		const snapshot = await this.#store.snapshotWithoutLease();
		const expiredSegments = /* @__PURE__ */ new Set();
		try {
			for (const segment of snapshot.segments) {
				const deadline = isTimePartitionSegment(segment) ? expiryCutoffOf(ages.get(segment.table) ?? maxAgeMs, clock) : void 0;
				const spec = deadline === void 0 ? void 0 : specOf(segment.table, segment.partitionSpecId);
				const end = spec === void 0 ? void 0 : specPartitionEndOf(spec, BigInt(segment.partitionStartMs));
				if (deadline !== void 0 && end !== void 0 && end <= deadline) expiredSegments.add(segment.path);
			}
		} finally {
			await snapshot.close();
		}
		const publications = [];
		for (const [table, current] of currents) {
			const deadline = expiryCutoffOf(ages.get(table) ?? maxAgeMs, clock);
			if (current !== void 0 && deadline !== void 0) {
				const result = await this.#expireTableFiles(table, current, deadline, (specId) => specOf(table, specId), histories.get(table));
				if (result !== void 0) publications.push(result);
			}
		}
		if (publications.length > 0 || expiredSegments.size > 0) await this.#publishAndExpire(publications, expiredSegments);
	}
	/**
	* テーブルのカタログの版から、期限切れのデータファイルを外した新しい版を組み立てる
	*
	* データファイルの期限は、spec の時間 transform とカタログに記録したパーティションの
	* 開始時刻から決める。期限切れのデータを含む版は、履歴の保持設定より優先して外す。
	*/
	async #expireTableFiles(table, current, deadline, specOf, history) {
		const expired = (file) => {
			const end = partitionEndOf(file, specOf);
			return end !== void 0 && end <= deadline;
		};
		const versions = partitionSnapshotsByData(await this.#catalog.listVersions(table), expired);
		if (versions.expired.length === 0) return;
		const snapshots = this.#previousVersions(versions.retained);
		const removed = new Set(current.dataFiles.filter(expired).map((file) => file.relativePath));
		const args = [
			snapshots.retained,
			history === void 0 ? void 0 : currentPartitionOf(history),
			history?.specs,
			history?.currentSpecId
		];
		return {
			record: removed.size > 0 ? await buildDeleteSnapshot(current, removed, ...args) : await buildHistorySnapshot(current, ...args),
			retained: snapshots.retained,
			expired: [...versions.expired, ...snapshots.expired]
		};
	}
	/** 次の版の公開に使う過去版の保持判定 */
	#previousVersions(versions) {
		const snapshotRetention = this.#snapshotRetention;
		if (snapshotRetention === false) return {
			retained: versions,
			expired: []
		};
		return partitionPreviousSnapshots(versions, lastUpdatedMsOf, snapshotRetention.minCount, snapshotRetention.maxAgeMs, Date.now());
	}
	/** 参照を外したファイルを削除し、削除が済んだものだけを再試行の対象から外す */
	async #reclaimFiles() {
		const pending = await this.#catalog.retiredFiles();
		if (pending.length === 0) return;
		const sealed = pending.filter((path) => parseSealedSegmentPath(path) !== void 0);
		const puffin = pending.filter((path) => isDeletionVectorPath(path));
		let deleted;
		try {
			deleted = [...await this.#store.reclaimFiles(sealed), ...await this.#store.deleteFiles(puffin)];
		} catch (error) {
			if (isCompactionInProgress(error)) return;
			throw error;
		}
		await this.#catalog.forgetRetiredFiles(deleted);
	}
	/** 自動コミットを無効にしている場合も、既存データの回収は進める */
	async #runRetention() {
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("expire data");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			await this.#refreshPartitionHistories();
			await this.#expireData();
			await this.#reclaimFiles();
		} finally {
			await release();
		}
	}
	/**
	* 置き換えたファイルの来歴と、引き継ぐ削除ベクターを求める
	*
	* 書き直したファイルには、元のファイルの先頭の行 ID を引き継ぎ、データ sequence number を
	* 新しい版にする。削除ベクターは、置き換えたファイルを参照するものを新しいファイルへ移す。
	*/
	async #replacedArtifacts(table, previous, version, outputs, replaced) {
		const rewrittenFiles = rewrittenFilesOf(previous, outputs, replaced, version);
		const replacedPaths = new Set(replaced.map((segment) => segment.path));
		let deleteFiles;
		if ((previous?.deleteFiles?.length ?? 0) > 0) {
			const carried = (previous?.deleteFiles ?? []).filter((file) => !replacedPaths.has(file.referencedDataFile));
			const rewritten = await buildCompactionDeletionVectors({
				encryption: this.#encryption,
				directory: this.#directory,
				table,
				version,
				previous,
				outputs,
				replaced
			});
			deleteFiles = [...carried, ...rewritten];
		}
		return {
			rewrittenFiles,
			deleteFiles
		};
	}
	/** コンパクション後のカタログを公開する。失敗した場合は rewrite の出力を一覧から外す */
	async #publishCompaction(previousRecords, getFile, catalogSegments, outputs, replaced, retiredPaths = /* @__PURE__ */ new Set()) {
		const publishedTables = [];
		try {
			const publications = [];
			for (const [table, registered] of this.#tables) {
				const previous = previousRecords.get(table);
				const previousPaths = dataPathsOf(previous);
				const segments = catalogSegments.filter((segment) => segment.table === table);
				if (!(previousPaths.size === segments.length && segments.every((segment) => previousPaths.has(segment.path)))) {
					const version = (previous?.version ?? 0) + 1;
					const tableSnapshot = {
						segments,
						getFile,
						close: () => Promise.resolve()
					};
					const replacedOfTable = replaced.filter((segment) => segment.table === table);
					const outputsOfTable = outputs.filter((segment) => segment.table === table);
					let rewrittenFiles;
					let deleteFiles;
					let replacedInputs;
					if (replacedOfTable.length > 0) {
						({rewrittenFiles, deleteFiles} = await this.#replacedArtifacts(table, previous, version, outputsOfTable, replacedOfTable));
						replacedInputs = replacedOfTable;
					}
					publications.push(await this.#buildRecord(table, registered, tableSnapshot, version, replacedInputs, rewrittenFiles, deleteFiles));
					publishedTables.push(table);
				}
			}
			if (publications.length > 0 || retiredPaths.size > 0) await this.#publishAndExpire(publications, retiredPaths);
			return publishedTables;
		} catch (error) {
			const outputPaths = outputs.map((segment) => segment.path);
			await retireFailedRewriteOutputs(this.#catalog, this.#store, outputPaths);
			throw error;
		}
	}
	/** カタログのすべてのバージョンが参照する相対パスを返す */
	async #retainedPathsOf() {
		const paths = /* @__PURE__ */ new Set();
		for (const table of this.#tables.keys()) for (const record of await this.#catalog.listVersions(table)) for (const path of dataPathsOf(record)) paths.add(path);
		return paths;
	}
	/** コミット 1 回分の、テーブル 1 つ分のレコードを組み立てる */
	async #buildCommitRecord(table, registered, snapshot, version, previous, replaced, outputs, schemaChanged) {
		if (replaced.length === 0 && !schemaChanged) return this.#buildRecord(table, registered, snapshot, version);
		const { rewrittenFiles, deleteFiles } = await this.#replacedArtifacts(table, previous, version, outputs, replaced);
		return this.#buildRecord(table, registered, snapshot, version, replaced, rewrittenFiles, deleteFiles);
	}
	/** テーブルのスキーマに応じた Iceberg のレコードを組み立てる */
	async #buildRecord(table, registered, snapshot, version, replaced, rewrittenFiles, deleteFilesOverride) {
		const versions = await this.#catalog.listVersions(table);
		const latestMetadata = versions.at(-1);
		const snapshots = this.#previousVersions(versions);
		const deletedFiles = replaced === void 0 || latestMetadata === void 0 ? [] : latestMetadata.dataFiles.filter((file) => replaced.some((segment) => segment.path === file.relativePath));
		let deleteFilesForBuild = deleteFilesOverride;
		if (deleteFilesForBuild === void 0 && replaced === void 0 && latestMetadata?.deleteFiles !== void 0) deleteFilesForBuild = latestMetadata.deleteFiles;
		return {
			record: toIcebergCatalogRecord(await buildIcebergFromFields({
				directory: this.#directory,
				encryption: this.#encryption,
				table,
				snapshot,
				version,
				fields: registered.kind === "scalar" ? fieldsOf(registered.schema) : fieldsForJson(registered.schema),
				...latestMetadata === void 0 ? {} : { previous: latestMetadata },
				retained: snapshots.retained,
				...rewrittenFiles === void 0 ? {} : { rewrittenFiles },
				...deleteFilesForBuild === void 0 ? {} : { deleteFiles: deleteFilesForBuild },
				...replaced === void 0 ? {} : {
					operation: "replace",
					deleted: deletedFilesOf(replaced),
					deletedFiles
				},
				properties: shreddingPropertiesOf(registered),
				partition: currentPartitionOf(registered.partitions),
				partitions: registered.partitions.specs,
				defaultSpecId: registered.partitions.currentSpecId
			})),
			...snapshots
		};
	}
	/**
	* 追加した行を確定し、変更のあったテーブルだけを Iceberg のカタログへ公開する
	*
	* エンジンが確定したセグメントを、そのままテーブルのデータファイルとして扱う。
	* カタログのファイル一覧と変わらない場合は、カタログを更新しない。
	*
	* カタログの読み書きは排他ロックで直列化する。読み取り中の snapshot がある間は、
	* その snapshot が閉じるまでコミットを待たせる。
	*
	* OPFS へのコミットが成功しても、カタログの公開に失敗した場合はリジェクトする。
	* そのデータは同じセッションの次の自動コミットまたは明示的な commit で公開される。
	* 公開できていないデータは、ストアを閉じたときや再起動したときの GC で削除されることがある。
	*/
	async commit() {
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("commit");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			await this.#refreshPartitionHistories();
			await this.#expireData();
			await this.#reclaimFiles();
			await this.#store.commit();
			await this.#expireData();
			await this.#reclaimFiles();
			const schemaRewrite = this.#pendingSchemaChanges.size > 0 || this.#pendingSchemaAdoptions.size > 0 ? await this.#rewriteSchemas() : void 0;
			let previousRecords;
			if (schemaRewrite === void 0) previousRecords = await this.#loadRecords();
			else {
				const { before, after, previousRecords: records } = schemaRewrite;
				await before.close();
				await after.close();
				previousRecords = records;
			}
			const replacedPaths = new Set((schemaRewrite?.replaced ?? []).map((segment) => segment.path));
			const supersededPaths = new Set((schemaRewrite?.replacedUnpublished ?? []).map((segment) => segment.path));
			const outputsByTable = /* @__PURE__ */ new Map();
			for (const segment of schemaRewrite?.outputs ?? []) {
				const outputs = outputsByTable.get(segment.table) ?? [];
				outputs.push(segment);
				outputsByTable.set(segment.table, outputs);
			}
			const replacedByTable = /* @__PURE__ */ new Map();
			for (const segment of schemaRewrite?.replaced ?? []) {
				const replaced = replacedByTable.get(segment.table) ?? [];
				replaced.push(segment);
				replacedByTable.set(segment.table, replaced);
			}
			const retainedPaths = await this.#retainedPathsOf();
			const snapshot = await this.#store.snapshot();
			let supersededInputPaths = [];
			try {
				const currentSegments = snapshot.segments.filter((segment) => dataPathsOf(previousRecords.get(segment.table)).has(segment.path));
				const uncoveredSegments = snapshot.segments.filter((segment) => !retainedPaths.has(segment.path));
				const rewriteOutputPaths = new Set([...schemaRewrite?.outputs ?? [], ...schemaRewrite?.unpublishedOutputs ?? []].map((segment) => segment.path));
				const covered = uncoveredSegments.filter((segment) => !rewriteOutputPaths.has(segment.path) && !supersededPaths.has(segment.path) && !this.#supersededSegmentPaths.has(segment.path) && currentSegments.some((current) => rangesOverlap(current, segment)));
				const coveredIds = new Set(covered.map((segment) => segment.id));
				const coveredPaths = covered.map((segment) => segment.path);
				if (coveredPaths.length > 0) await this.#publishAndExpire([], new Set(coveredPaths));
				const publications = [];
				for (const [table, registered] of this.#tables) {
					const previous = previousRecords.get(table);
					const previousPaths = dataPathsOf(previous);
					const segments = snapshot.segments.filter((segment) => {
						if (segment.table !== table) return false;
						const { path } = segment;
						if (replacedPaths.has(path) || supersededPaths.has(path) || this.#supersededSegmentPaths.has(path)) return false;
						if (previousPaths.has(path)) return true;
						return !retainedPaths.has(path) && !coveredIds.has(segment.id);
					});
					const currentPaths = new Set(segments.map((segment) => segment.path));
					const unchanged = previousPaths.size === currentPaths.size && [...currentPaths].every((path) => previousPaths.has(path));
					const schemaChanged = this.#pendingSchemaChanges.has(table) && previous !== void 0;
					const partitionChanged = this.#pendingPartitionChanges.has(table) && previous !== void 0;
					if (!unchanged || schemaChanged || partitionChanged) {
						const tableSnapshot = {
							segments,
							getFile: snapshot.getFile,
							close: () => Promise.resolve()
						};
						const version = (previous?.version ?? 0) + 1;
						publications.push(await this.#buildCommitRecord(table, registered, tableSnapshot, version, previous, replacedByTable.get(table) ?? [], outputsByTable.get(table) ?? [], schemaChanged));
					}
				}
				if (publications.length > 0 || supersededPaths.size > 0) await this.#publishAndExpire(publications, supersededPaths);
				supersededInputPaths = (schemaRewrite?.replacedUnpublished ?? []).map((segment) => segment.path);
				this.#pendingSchemaChanges.clear();
				this.#pendingSchemaAdoptions.clear();
				this.#pendingPartitionChanges.clear();
			} catch (error) {
				const outputPaths = [...schemaRewrite?.outputs ?? [], ...schemaRewrite?.unpublishedOutputs ?? []].map((segment) => segment.path);
				await retireFailedRewriteOutputs(this.#catalog, this.#store, outputPaths);
				throw error;
			} finally {
				await snapshot.close();
			}
			await this.#finalizeSupersededSegments(supersededInputPaths);
			await this.#reclaimFiles();
		} finally {
			await release();
		}
	}
	/**
	* カタログの最新版が参照しているセグメントだけを返す
	*
	* カタログに記録がないテーブルは含まれない。返した一覧を閉じるまで、カタログの
	* 読み取りロックと、基になるストアの読み取りロックを保持する。
	*
	* `getFile()` は保存したままのファイルを返す。`decrypt: true` を指定すると、暗号化
	* ストアでは復号した通常の Parquet を返す。`segment.bytes` は常に保存時の長さである。
	*/
	async snapshot(options = {}) {
		if (arguments.length > 1) throw new TypeError(`snapshot expects at most one argument, actual=${arguments.length}`);
		validateOptions("Store.snapshot", options, ["decrypt"]);
		if (options.decrypt !== void 0 && typeof options.decrypt !== "boolean") throw new TypeError(`Store.snapshot.decrypt must be a boolean: actual=${typeof options.decrypt}`);
		return await this.#openSnapshot(void 0, options.decrypt === true);
	}
	/** スナップショットを開く。Iceberg の構造を扱う内部の入口 */
	#openSnapshot(version, decrypt = false) {
		return this.#openSnapshotWith(async () => {
			const records = await this.#loadRecords(version);
			if (version !== void 0 && records.size === 0 && this.#tables.size > 0) throw new SnapshotVersionNotFoundError(version);
			return records;
		}, decrypt);
	}
	/** 指定した時刻以前の最新のスナップショットを開く */
	#openSnapshotAt(timestampMs) {
		if (!Number.isSafeInteger(timestampMs) || timestampMs < 0) return Promise.reject(/* @__PURE__ */ new RangeError(`invalid timestampMs: expected a non-negative safe integer, actual=${timestampMs}`));
		return this.#openSnapshotWith(async () => {
			const records = await this.#loadRecordsAt(timestampMs);
			if (records.size === 0 && this.#tables.size > 0) throw new SnapshotAtNotFoundError(timestampMs);
			return records;
		}, false);
	}
	/** レコードを解決してスナップショットを開く */
	async #openSnapshotWith(resolveRecords, decrypt) {
		if (this.#closed) throw new Error("store is closed");
		const release = await this.#withCatalogLockStep(() => acquireCatalogReadLock(this.#catalogLock));
		let inner;
		try {
			inner = await this.#store.snapshot(decrypt);
		} catch (error) {
			await release();
			throw error;
		}
		try {
			const records = await resolveRecords();
			if (this.#closed) throw new Error("store is closed");
			const visiblePaths = this.#visiblePathsOf(records);
			const segments = inner.segments.filter((segment) => this.#tables.has(segment.table) && visiblePaths.has(segment.path));
			let closed = false;
			const close = async () => {
				if (closed) return;
				closed = true;
				this.#snapshotReleases.delete(close);
				try {
					await inner.close();
				} finally {
					await release();
				}
			};
			this.#snapshotReleases.add(close);
			const snapshot = {
				segments,
				getFile: inner.getFile,
				getDeleteFile: async (file) => {
					if (closed) throw new Error("snapshot is closed");
					if (!visiblePaths.has(file.puffinRelativePath)) throw new Error(`deletion vector is not visible in this snapshot: path=${file.puffinRelativePath}`);
					const bytes = await readIcebergFile(this.#directory, file.puffinRelativePath);
					const data = new Uint8Array(bytes.byteLength);
					data.set(bytes);
					const name = file.puffinRelativePath.split("/").at(-1) ?? "deletion-vector.puffin";
					return new File([data], name);
				},
				close,
				records
			};
			if (this.#encryption !== void 0) registerEncryptedSnapshot(snapshot, decrypt);
			return snapshot;
		} catch (error) {
			try {
				await inner.close();
			} finally {
				await release();
			}
			throw error;
		}
	}
	/**
	* スナップショットを開いて処理し、処理が終わったら必ず閉じる
	*
	* `snapshot()` を直接開く場合と違い、例外が起きた場合も close を呼ぶ。スナップショットを
	* 開いたままにすると、そのストアの commit() と compact() が SnapshotOpenError になる。
	*/
	async withSnapshot(operation, options) {
		const snapshot = await this.snapshot(options);
		try {
			return await operation(snapshot);
		} finally {
			await snapshot.close();
		}
	}
	/**
	* カタログが参照しているファイルだけでコンパクションし、カタログを切り替える
	*
	* 未公開のセグメントがある場合は、カタログが参照しているファイルを消さないよう、
	* コンパクションを拒否する。カタログを公開するまで読み取りリースを保持し、公開後に
	* 解放する。これにより、入力ファイルの削除は新しいカタログの公開後に行われる。
	*/
	compact() {
		return this.#runCompaction(true, COMPACTION_MIN_FILE_COUNT);
	}
	/**
	* コンパクションを 1 回実行する
	*
	* `maintainBefore` が false の場合は、コンパクションの前に期限切れと回収を行わない。
	* 自動の周期では、直前に commit が同じ保守を行っているため、重ねて走らせない。
	*/
	async #runCompaction(maintainBefore, minFileCount) {
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("compact");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			await this.#refreshPartitionHistories();
			if (maintainBefore) {
				await this.#expireData();
				await this.#reclaimFiles();
			}
			const result = await this.#compactUnderCatalogLock(minFileCount);
			await this.#reclaimFiles();
			return result;
		} finally {
			await release();
		}
	}
	/**
	* 登録したテーブルの行を読む
	*
	* 現在のカタログが参照するデータファイルを読み、削除ベクターに記録された位置の行を
	* 除いて返す。削除ベクターを適用するのはこの API であり、`snapshot()` の
	* `getFile()` が返す Parquet には削除済みの行も含まれる。
	*
	* スカラーカラムのテーブルでは `where` を受け付ける。JSON テーブルでは `where` を
	* 受け付けず、payload をそのまま JSON の値として返す。
	*/
	async read(tableName, options = {}) {
		if (this.#closed) throw new Error("store is closed");
		const registered = this.#tables.get(tableName);
		if (registered === void 0) throw new Error(`table is not registered: table=${tableName}`);
		if (registered.kind === "json") {
			if (options.where !== void 0) throw new RangeError("where is not supported for json tables");
			return await this.withSnapshot((snapshot) => {
				const record = snapshot.records.get(tableName);
				if (record === void 0) return [];
				return readJsonTableRows({
					directory: this.#directory,
					table: tableName,
					segments: snapshot.segments,
					getFile: snapshot.getFile,
					dataFiles: record.dataFiles,
					deleteFiles: record.deleteFiles ?? [],
					payload: registered.schema.payload
				});
			}, { decrypt: true });
		}
		return await this.withSnapshot((snapshot) => {
			const record = snapshot.records.get(tableName);
			if (record === void 0) return [];
			const fields = catalogFieldsOf(record, registered.schema);
			if (options.where !== void 0) validateFilter(fields, options.where);
			return readTableRows({
				directory: this.#directory,
				table: tableName,
				segments: snapshot.segments,
				getFile: snapshot.getFile,
				dataFiles: record.dataFiles,
				deleteFiles: record.deleteFiles ?? [],
				fields,
				where: options.where
			});
		}, { decrypt: true });
	}
	/**
	* 行を 1 つずつ読む
	*
	* `read()` と違い、すべての行をメモリに載せない。反復している間はスナップショットを
	* 開いたままにするため、`for await` を抜けるとスナップショットを閉じる。
	*/
	readStream(tableName, options = {}) {
		if (this.#closed) throw new Error("store is closed");
		const registered = this.#tables.get(tableName);
		if (registered === void 0) throw new Error(`table is not registered: table=${tableName}`);
		if (registered.kind === "json") return this.#readJsonStream(tableName, registered.schema.payload, options.where);
		return this.#readStream(tableName, registered.schema, options.where);
	}
	/** スナップショットを開いたまま、行を 1 ファイルずつ返す */
	async *#readStream(tableName, schema, where) {
		const snapshot = await this.snapshot({ decrypt: true });
		try {
			const record = snapshot.records.get(tableName);
			if (record === void 0) return;
			const fields = catalogFieldsOf(record, schema);
			if (where !== void 0) validateFilter(fields, where);
			yield* iterateTableRows({
				directory: this.#directory,
				table: tableName,
				segments: snapshot.segments,
				getFile: snapshot.getFile,
				dataFiles: record.dataFiles,
				deleteFiles: record.deleteFiles ?? [],
				fields,
				where
			});
		} finally {
			await snapshot.close();
		}
	}
	/** スナップショットを開いたまま、JSON テーブルの行を 1 ファイルずつ返す */
	async *#readJsonStream(tableName, payload, where) {
		if (where !== void 0) throw new RangeError("where is not supported for json tables");
		const snapshot = await this.snapshot({ decrypt: true });
		try {
			const record = snapshot.records.get(tableName);
			if (record === void 0) return;
			yield* iterateJsonTableRows({
				directory: this.#directory,
				table: tableName,
				segments: snapshot.segments,
				getFile: snapshot.getFile,
				dataFiles: record.dataFiles,
				deleteFiles: record.deleteFiles ?? [],
				payload
			});
		} finally {
			await snapshot.close();
		}
	}
	/**
	* 述語に一致する行を削除する
	*
	* 行はデータファイル内の位置で削除ベクターに記録する。同じデータファイルにすでに
	* 削除ベクターがある場合は、位置を統合して 1 つの削除ベクターにする。
	* JSON テーブルでは、型付きのカラムだけを述語の行に渡す。VARIANT の payload は渡さない。
	*/
	async deleteWhere(tableName, predicate) {
		if (this.#closed) throw new Error("store is closed");
		if (this.#tables.get(tableName) === void 0) throw new Error(`table is not registered: table=${tableName}`);
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("deleteWhere");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			await this.#refreshPartitionHistories();
			const current = this.#tables.get(tableName);
			if (current === void 0) throw new Error(`table is not registered: table=${tableName}`);
			const record = await this.#catalog.load(tableName);
			if (record === void 0) return 0;
			const inner = await this.#store.snapshot(true);
			let listing;
			try {
				listing = await this.#store.snapshotWithoutLease();
				const currentPaths = dataPathsOf(record);
				const tableSegments = inner.segments.filter((segment) => currentPaths.has(segment.path));
				const existing = await readDeletionPositions(this.#directory, record.deleteFiles ?? []);
				const scanFields = current.kind === "scalar" ? catalogFieldsOf(record, current.schema) : jsonColumnsOf(current.schema);
				const scan = await scanForDeletions({
					segments: tableSegments,
					getFile: inner.getFile,
					dataFiles: record.dataFiles,
					fields: scanFields,
					existing,
					predicate
				});
				if (scan.newlyDeleted === 0) return 0;
				const { deleteFiles: newDeleteFiles } = await writeDeletionVectors({
					directory: this.#directory,
					table: tableName,
					version: record.version + 1,
					affected: scan.affected,
					dataFiles: record.dataFiles
				});
				const newlyAffected = new Set(scan.affected.keys());
				const deleteFiles = [...newDeleteFiles];
				for (const file of record.deleteFiles ?? []) if (!newlyAffected.has(file.referencedDataFile)) deleteFiles.push(file);
				const listingSegments = listing.segments.filter(({ path }) => currentPaths.has(path));
				const scanPaths = new Set(tableSegments.map(({ path }) => path));
				if (listingSegments.length !== scanPaths.size || listingSegments.some(({ path }) => !scanPaths.has(path))) throw new Error(`snapshot segments changed during delete: paths=${scanPaths.size}, listed=${listingSegments.length}`);
				const tableSnapshot = {
					segments: listingSegments,
					getFile: listing.getFile,
					close: () => Promise.resolve()
				};
				const snapshots = this.#previousVersions(await this.#catalog.listVersions(tableName));
				const built = await buildIcebergFromFields({
					directory: this.#directory,
					encryption: this.#encryption,
					table: tableName,
					snapshot: tableSnapshot,
					version: record.version + 1,
					previous: record,
					retained: snapshots.retained,
					fields: current.kind === "scalar" ? fieldsOf(current.schema) : fieldsForJson(current.schema),
					operation: "delete",
					deleteFiles,
					partition: currentPartitionOf(current.partitions),
					partitions: current.partitions.specs,
					defaultSpecId: current.partitions.currentSpecId
				});
				await this.#publishAndExpire([{
					record: toIcebergCatalogRecord(built),
					...snapshots
				}]);
				return scan.newlyDeleted;
			} finally {
				try {
					await listing?.close();
				} finally {
					await inner.close();
				}
			}
		} finally {
			await release();
		}
	}
	/** カタログを排他している間に、読み取り用のファイルを残したまま 1 組を書き直す */
	async #compactUnderCatalogLock(minFileCount) {
		if (this.#pendingSchemaChanges.size > 0 || this.#pendingSchemaAdoptions.size > 0) {
			const published = await this.#rewriteSchemasAndPublish();
			for (const table of published) this.#pendingSchemaChanges.delete(table);
			this.#pendingSchemaAdoptions.clear();
		}
		const before = await this.#store.snapshot();
		try {
			const previousRecords = await this.#loadRecords();
			const retainedPaths = await this.#retainedPathsOf();
			const currentPaths = /* @__PURE__ */ new Set();
			for (const record of previousRecords.values()) for (const path of dataPathsOf(record)) currentPaths.add(path);
			if (before.segments.some((segment) => this.#tables.has(segment.table) && !retainedPaths.has(segment.path) && !this.#supersededSegmentPaths.has(segment.path))) throw new UnpublishedSegmentsError();
			const lineage = {};
			const rewriteTables = /* @__PURE__ */ new Set();
			for (const [table, record] of previousRecords) {
				let complete = true;
				for (const file of record.dataFiles) {
					if (file.firstRowId === void 0 || file.dataSequenceNumber === void 0) {
						complete = false;
						break;
					}
					lineage[file.relativePath] = [file.firstRowId, String(file.dataSequenceNumber)];
				}
				if (complete) rewriteTables.add(table);
			}
			if (rewriteTables.size === 0) return {
				compacted: 0,
				replaced: 0
			};
			const result = await this.#store.rewrite([...rewriteTables], lineage, minFileCount);
			if (result.compacted === 0 && result.replaced === 0) return result;
			const after = await this.#store.snapshotWithoutLease();
			try {
				const beforeIds = new Set(before.segments.map((segment) => segment.id));
				const outputs = after.segments.filter((segment) => !beforeIds.has(segment.id));
				const replaced = before.segments.filter((input) => currentPaths.has(input.path) && outputs.some((output) => output.table === input.table && output.partitionStartMs === input.partitionStartMs && output.partitionName === input.partitionName && input.sequence >= output.sequence && input.lastSequence <= output.lastSequence));
				const replacedIds = new Set(replaced.map((segment) => segment.id));
				const catalogSegments = [...before.segments.filter((segment) => currentPaths.has(segment.path) && !replacedIds.has(segment.id)), ...outputs];
				await this.#publishCompaction(previousRecords, combinedGetFile(before, after), catalogSegments, outputs, replaced);
			} finally {
				await after.close();
			}
			return result;
		} finally {
			await before.close();
		}
	}
	/**
	* ストアを閉じ、カタログが参照していない Parquet を回収してからカタログを閉じる
	*
	* ほかのタブが同じストアを開いている場合は、ファイルの安全性を優先して回収しない。
	*/
	async close() {
		if (this.#closed) return;
		this.#closed = true;
		if (this.#backgroundTaskTimer !== void 0) {
			clearInterval(this.#backgroundTaskTimer);
			this.#backgroundTaskTimer = void 0;
		}
		const releases = [...this.#snapshotReleases];
		this.#snapshotReleases.clear();
		await Promise.allSettled(releases.map((close) => close()));
		await this.#backgroundTask;
		let committed = false;
		try {
			await this.commit();
			committed = true;
		} finally {
			try {
				await this.#store.close();
				if (committed) await navigator.locks.request(this.#catalogLock, { ifAvailable: true }, async (lock) => {
					if (lock !== null) await gcOrphanFiles(this.#directory, this.#catalog, this.#catalogName, this.#encryption);
				});
			} finally {
				this.#catalog.close();
				openCatalogNames.delete(this.#catalogName);
			}
		}
	}
};
/** 書き直すファイルの、先頭の行 ID とデータ sequence number を集める */
function lineageOf(record, table) {
	const lineage = {};
	for (const file of record.dataFiles) {
		if (file.firstRowId === void 0 || file.dataSequenceNumber === void 0 || file.partitionStartMs === void 0) throw new Error(`cannot rewrite a table without lineage or partition: table=${table}`);
		lineage[file.relativePath] = [file.firstRowId, String(file.dataSequenceNumber)];
	}
	return lineage;
}
/** 書き直した出力ファイルごとに、先頭行 ID と新しいデータ sequence number を求める */
function rewrittenFilesOf(previous, outputs, replaced, version) {
	const rewrittenFiles = /* @__PURE__ */ new Map();
	for (const output of outputs) {
		let inputs = replaced.filter((input) => isInputOf(output, input));
		if (inputs.length === 0) inputs = replaced.filter((input) => hasSamePartitionRange(output, input));
		const inputFiles = inputs.flatMap((input) => {
			const { path } = input;
			const file = previous?.dataFiles.find((candidate) => candidate.relativePath === path);
			return file === void 0 ? [] : [file];
		});
		if (inputFiles.length !== inputs.length) throw new Error(`compaction input is missing from the catalog: table=${output.table}`);
		let firstRowId;
		for (const file of inputFiles) {
			if (file.firstRowId === void 0) throw new Error(`row lineage is missing from the catalog: path=${file.relativePath}`);
			const value = BigInt(file.firstRowId);
			firstRowId = firstRowId === void 0 || value < firstRowId ? value : firstRowId;
		}
		if (firstRowId === void 0) throw new Error(`compaction input is empty: table=${output.table}`);
		rewrittenFiles.set(output.path, {
			firstRowId,
			dataSequenceNumber: version
		});
	}
	return rewrittenFiles;
}
/** ワーカーの起動時点で期限切れに見えた、現在のスナップショットのデータを集計する */
async function startupExpiryCandidatesOf(catalog, store, maxAgeMs, tableAges) {
	const { wallMs } = await store.maintenanceClock();
	const bootWall = BigInt(wallMs);
	const partitions = /* @__PURE__ */ new Set();
	let segments = 0;
	let bytes = 0n;
	for (const table of await catalog.listTables()) {
		const age = tableAges.get(table) ?? maxAgeMs;
		const record = await catalog.load(table);
		if (record !== void 0) {
			const history = partitionHistoryOfMetadata(record.metadataBytes);
			const specOf = (specId) => history?.specs[specId];
			const deadline = bootWall - BigInt(age);
			for (const file of record.dataFiles) {
				const end = partitionEndOf(file, specOf);
				if (end !== void 0 && end <= deadline) {
					partitions.add(file.relativePath.slice(0, file.relativePath.lastIndexOf("/")));
					segments += 1;
					bytes += BigInt(file.sizeInBytes);
				}
			}
		}
	}
	return {
		partitions: partitions.size,
		segments,
		bytes
	};
}
/**
* 指定した版のカタログレコードを返す
*
* 要求した版が、保持している最新の版より後なら最新の版を返す。保持している範囲の
* 欠番と、保持している最も古い版より前の版は、版が存在しないものとしてエラーにする。
*/
function recordAtVersion(versions, version) {
	const [oldest] = versions;
	const newest = versions.at(-1);
	if (oldest === void 0 || newest === void 0) return;
	if (version < oldest.version) throw new SnapshotVersionNotFoundError(version);
	if (version > newest.version) return newest;
	const record = versions.find((candidate) => candidate.version === version);
	if (record === void 0) throw new SnapshotVersionNotFoundError(version);
	return record;
}
export { JsonTable, PartitionSpecMismatchError, RetentionShorterThanPartitionUnitError, SchemaMismatchError, SnapshotOpenError, IcebergStore as Store, StoreEncryptionError, Table, TableKindMismatchError, UnpublishedSegmentsError, UnsupportedFormatError, isStoreRetentionConflictError };
