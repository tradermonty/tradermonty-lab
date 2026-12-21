// Patched copy of @shiguredo/ake 2026.1.0-canary.8 index.js (npm, Apache-2.0): classic SharedWorker, or a dedicated Worker when __akeWorkerMode is "dedicated".
import { A as lastUpdatedMsOf, At as isSamePartitionDefinition, B as UnsupportedFormatError, C as partitionSpecsOfMetadata, Ct as isValidFieldId, D as userFieldsOfMetadata, Dt as validateName, E as tableKindOfMetadata, Et as transferablesOf, F as SnapshotAtNotFoundError, Ft as normalizePartitionHistory, G as decryptParquet, H as jsonColumnsOf, I as SnapshotOpenError, It as partitionFieldName, J as encrypt, K as splitParquet, L as SnapshotVersionNotFoundError, Lt as partitionHistoryOf, M as PartitionSpecMismatchError, Mt as isTimeTransform, N as RetentionShorterThanPartitionUnitError, Nt as isTimeTransformName, O as IcebergCatalog, Ot as wireDefaultsOf, P as SchemaMismatchError, Pt as normalizePartition, R as TableKindMismatchError, Rt as partitionTransformOf, S as partitionHistoryOfMetadata, St as hasDefaultValue, T as shreddingPropertiesOf, Tt as resolvedFieldsOf, U as jsonShreddedKeysOf, V as JsonTable, W as ParquetEncryptor, X as validateEncryptionKey, Y as importEncryptionKey, _ as catalogFieldsOf, _t as columnsFromBatch, at as readParquetFooter, b as expectedPartitionSpecs, bt as ensureRewritableDefaults, c as readRecordCountOf, dt as callInitializedWasm, f as fieldsForJson, g as ICEBERG_VALUE_TYPES, gt as RowBuffer, h as resolvedSchemaOf, ht as PARTITION_COLUMN_NAME, it as readParquetColumns, j as toIcebergCatalogRecord, jt as isSingleTimePartition, k as fromCatalogStatistics, kt as currentPartitionOf, l as registerEncryptedSnapshot, lt as ensurePackagedWasm, m as planParquetForPush, mt as verifyDeletionVector, n as buildHistorySnapshot, ot as readParquetTail, p as matchesIcebergSchema, pt as buildDeletionVectors, q as decrypt, r as buildIcebergFromFields, s as readIcebergFile, st as readParquetVariants, t as buildDeleteSnapshot, u as writeIcebergFile, ut as ake_wasm_bg_default, v as deletedFilesOf, vt as compatibleFieldIds, w as resolvedSchemaOfMetadata, wt as mergeDefaults, x as fieldIdsOfMetadata, xt as fieldsOf, y as ensureShreddingMatches, yt as defaultsOf, z as UnpublishedSegmentsError, zt as validatePartition } from "./export-a2875a69.js";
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
* partition spec は含めない。field ID は新規登録ではまだ決まっていないため、
* 定義には含めず、カタログにあるときだけエンジンの ID と直接照合する。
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
* 既定値があるかどうかは呼び出し側が判定する。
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
// src/remote/http.ts
/** 既定の fetch を、this に依存しない関数として返す */
const defaultFetch = (url, init) => fetch(url, init);
// src/remote/json.ts
/** number で正確に表せる整数の最大値 */
const MAX_SAFE_INTEGER = BigInt(Number.MAX_SAFE_INTEGER);
/** number で正確に表せる整数の最小値 */
const MIN_SAFE_INTEGER = BigInt(Number.MIN_SAFE_INTEGER);
/** JSON の数値の並び。整数かどうかは小数部と指数部の有無で判定する */
const NUMBER_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u;
/** JSON の文字列に含まれる、そのままでは書けない文字の判定 */
const CONTROL_CHARACTER_LIMIT = 32;
/** JSON の 4 桁の 16 進数 */
const HEX_DIGITS$1 = 4;
/** 16 進数の文字列かどうか */
const HEX_PATTERN = /^[0-9a-fA-F]{4}$/u;
/** JSON の文字列を読み解くときの、空白を飛ばす対象 */
function isWhitespace(character) {
	return character === " " || character === "	" || character === "\n" || character === "\r";
}
/** JSON を読む位置と文字列を持つ読み取り器 */
var JsonReader = class {
	#text;
	#position = 0;
	constructor(text) {
		this.#text = text;
	}
	/** 値を 1 つ読み、末尾に余分な文字がないことを確かめる */
	read() {
		this.#skipWhitespace();
		const value = this.#readValue();
		this.#skipWhitespace();
		if (this.#position !== this.#text.length) throw this.#error("unexpected trailing characters");
		return value;
	}
	/** 現在位置の文字を返す */
	#peek() {
		return this.#text[this.#position];
	}
	/** 空白文字を飛ばす */
	#skipWhitespace() {
		while (isWhitespace(this.#peek())) this.#position += 1;
	}
	/** 解釈に失敗したことを表す例外を作る */
	#error(message) {
		return /* @__PURE__ */ new SyntaxError(`invalid JSON: ${message} at position ${this.#position}`);
	}
	/** 現在位置の値を読む */
	#readValue() {
		const character = this.#peek();
		if (character === void 0) throw this.#error("unexpected end of input");
		if (character === "{") return this.#readObject();
		if (character === "[") return this.#readArray();
		if (character === "\"") return this.#readString();
		if (character === "t") return this.#readLiteral("true", true);
		if (character === "f") return this.#readLiteral("false", false);
		if (character === "n") return this.#readLiteral("null", null);
		if (character === "-" || character >= "0" && character <= "9") return this.#readNumber();
		throw this.#error(`unexpected character ${JSON.stringify(character)}`);
	}
	/** 文字列のリテラルを読む */
	#readLiteral(text, value) {
		if (!this.#text.startsWith(text, this.#position)) throw this.#error(`expected ${text}`);
		this.#position += text.length;
		return value;
	}
	/** 文字列を読む。エスケープを解き、制御文字を拒否する */
	#readString() {
		if (this.#peek() !== "\"") throw this.#error("expected a string");
		this.#position += 1;
		let result = "";
		while (true) {
			const character = this.#text[this.#position];
			if (character === void 0) throw this.#error("unterminated string");
			this.#position += 1;
			if (character === "\"") return result;
			if (character === "\\") result += this.#readEscape();
			else {
				const codePoint = character.codePointAt(0);
				if (codePoint === void 0 || codePoint < CONTROL_CHARACTER_LIMIT) throw this.#error("control character in string");
				result += character;
			}
		}
	}
	/** 文字列の中のエスケープを 1 つ読む */
	#readEscape() {
		const escape = this.#text[this.#position];
		if (escape === void 0) throw this.#error("unterminated escape");
		this.#position += 1;
		switch (escape) {
			case "\"": return "\"";
			case "\\": return "\\";
			case "/": return "/";
			case "b": return "\b";
			case "f": return "\f";
			case "n": return "\n";
			case "r": return "\r";
			case "t": return "	";
			case "u": {
				const digits = this.#text.slice(this.#position, this.#position + HEX_DIGITS$1);
				if (!HEX_PATTERN.test(digits)) throw this.#error("invalid unicode escape");
				this.#position += HEX_DIGITS$1;
				return String.fromCodePoint(Number.parseInt(digits, 16));
			}
			default: throw this.#error(`invalid escape ${JSON.stringify(escape)}`);
		}
	}
	/** 数値を読む。整数で安全な範囲を超えるものは bigint にする */
	#readNumber() {
		const match = NUMBER_PATTERN.exec(this.#text.slice(this.#position));
		if (match === null) throw this.#error("invalid number");
		const [lexeme] = match;
		if (lexeme === void 0) throw this.#error("invalid number");
		this.#position += lexeme.length;
		if (!/[.eE]/u.test(lexeme)) {
			const integer = BigInt(lexeme);
			if (integer >= MIN_SAFE_INTEGER && integer <= MAX_SAFE_INTEGER) return Number(lexeme);
			return integer;
		}
		return Number(lexeme);
	}
	/** 配列を読む */
	#readArray() {
		this.#position += 1;
		this.#skipWhitespace();
		const values = [];
		if (this.#peek() === "]") {
			this.#position += 1;
			return values;
		}
		while (true) {
			values.push(this.#readValue());
			this.#skipWhitespace();
			const character = this.#peek();
			if (character === ",") {
				this.#position += 1;
				this.#skipWhitespace();
			} else if (character === "]") {
				this.#position += 1;
				return values;
			} else throw this.#error("expected ',' or ']'");
		}
	}
	/** オブジェクトを読む。__proto__ のようなキーでもプロトタイプを変えない */
	#readObject() {
		this.#position += 1;
		this.#skipWhitespace();
		const entries = [];
		if (this.#peek() === "}") {
			this.#position += 1;
			return Object.fromEntries(entries);
		}
		while (true) {
			if (this.#peek() !== "\"") throw this.#error("expected an object key");
			const key = this.#readString();
			this.#skipWhitespace();
			if (this.#peek() !== ":") throw this.#error("expected ':'");
			this.#position += 1;
			this.#skipWhitespace();
			const value = this.#readValue();
			entries.push([key, value]);
			this.#skipWhitespace();
			const character = this.#peek();
			if (character === ",") {
				this.#position += 1;
				this.#skipWhitespace();
			} else if (character === "}") {
				this.#position += 1;
				return Object.fromEntries(entries);
			} else throw this.#error("expected ',' or '}'");
		}
	}
};
/**
* JSON のテキストを読む
*
* 安全な整数の範囲を超える整数は bigint として返す。構文が正しくなければ
* SyntaxError を投げる。
*/
function parseJson(text) {
	return new JsonReader(text).read();
}
/** 値を JSON の文字列にする。bigint は引用符を付けずに整数として書く */
function stringifyJson(value) {
	const text = writeJson(value, /* @__PURE__ */ new Set());
	if (text === void 0) throw new TypeError("value cannot be represented as JSON");
	return text;
}
/**
* 値を JSON の文字列にする
*
* オブジェクトのプロパティは JSON.stringify と同じように扱い、undefined の
* プロパティは省き、配列の undefined と関数は null にする。循環参照は拒否する。
*/
function writeJson(value, active) {
	if (value === null) return "null";
	switch (typeof value) {
		case "boolean": return value ? "true" : "false";
		case "string": return JSON.stringify(value);
		case "number":
			if (!Number.isFinite(value)) throw new TypeError("JSON cannot represent a non-finite number");
			return Object.is(value, -0) ? "0" : JSON.stringify(value);
		case "bigint": return value.toString();
		case "undefined":
		case "function":
		case "symbol": return;
		case "object": break;
		default: throw new TypeError(`value cannot be represented as JSON: type=${typeof value}`);
	}
	if (active.has(value)) throw new TypeError("JSON cannot represent a circular reference");
	active.add(value);
	try {
		if (Array.isArray(value)) return `[${value.map((item) => writeJson(item, active) ?? "null").join(",")}]`;
		const entries = [];
		for (const key of Object.keys(value)) {
			const text = writeJson(Reflect.get(value, key), active);
			if (text !== void 0) entries.push(`${JSON.stringify(key)}:${text}`);
		}
		return `{${entries.join(",")}}`;
	} finally {
		active.delete(value);
	}
}
// src/remote/uuid.ts
/** 16 進数の 1 桁のための文字 */
const HEX_DIGITS = "0123456789abcdef";
/** タイムスタンプに使える最大のミリ秒 (48 bit) */
const MAX_TIMESTAMP_MS = 2n ** 48n - 1n;
/** カタログと IndexedDB の両方で、版を限定せずに UUID の書式を検証する */
function isUuid(value) {
	return typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(value);
}
/** UUIDv7 の時刻と乱数から文字列を作る */
function uuidV7(nowMs = Date.now()) {
	if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new RangeError(`UUIDv7 timestamp is invalid: ${String(nowMs)}`);
	const timestamp = BigInt(nowMs);
	if (timestamp > MAX_TIMESTAMP_MS) throw new RangeError(`UUIDv7 timestamp is out of range: ${String(nowMs)}`);
	const bytes = crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(16));
	bytes[0] = Number(timestamp >> 40n & 255n);
	bytes[1] = Number(timestamp >> 32n & 255n);
	bytes[2] = Number(timestamp >> 24n & 255n);
	bytes[3] = Number(timestamp >> 16n & 255n);
	bytes[4] = Number(timestamp >> 8n & 255n);
	bytes[5] = Number(timestamp & 255n);
	bytes[6] = (bytes[6] ?? 0) & 15 | 112;
	bytes[8] = (bytes[8] ?? 0) & 63 | 128;
	const text = Array.from(bytes, (byte) => HEX_DIGITS.charAt(byte >>> 4) + HEX_DIGITS.charAt(byte & 15)).join("");
	return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}
// src/remote/iceberg_rest_types.ts
/** 応答の形が Iceberg REST Catalog の型と合わないことを表す例外 */
var IcebergRestProtocolError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "IcebergRestProtocolError";
	}
};
/** undefined の値を除いた JSON のオブジェクトを作る */
function jsonObjectOf(entries) {
	const result = {};
	for (const [key, value] of Object.entries(entries)) if (value !== void 0) result[key] = value;
	return result;
}
/** JSON の値がオブジェクトかどうか */
function isJsonObject$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** JSON の値が配列かどうか */
function isJsonArray(value) {
	return Array.isArray(value);
}
/** 設定には認証情報も含まれるため、文字列やオブジェクトの内容を診断に出さない */
function protocolError(path, expected, value) {
	let actual;
	if (typeof value === "string") actual = "invalid string";
	else if (value === void 0) actual = "missing";
	else if (isJsonArray(value)) actual = "array";
	else if (isJsonObject$1(value)) actual = "object";
	else actual = String(value);
	return new IcebergRestProtocolError(`${path}: expected=${expected}, actual=${actual}`);
}
/**
* カタログの設定やストレージの認証情報の診断を作る
*
* 設定値には認証情報が含まれるため、値そのものや文字列の内容は出さず、型の名前だけを示す。
*/
function configProtocolError(path, expected, value) {
	let actual;
	if (value === void 0) actual = "missing";
	else if (value === null) actual = "null";
	else if (isJsonArray(value)) actual = "array";
	else if (isJsonObject$1(value)) actual = "object";
	else actual = `invalid ${typeof value}`;
	return new IcebergRestProtocolError(`${path}: expected=${expected}, actual=${actual}`);
}
/** 設定のオブジェクトを確かめる。値は診断に出さず、型の名前だけを示す */
function requireConfigObject(value, path) {
	if (!isJsonObject$1(value)) throw configProtocolError(path, "an object", value);
	return value;
}
/** 設定の配列を確かめる。値は診断に出さず、型の名前だけを示す */
function requireConfigArray(value, path) {
	if (!isJsonArray(value)) throw configProtocolError(path, "an array", value);
	return value;
}
/** 設定の文字列を確かめる。内容は診断に出さず、型の名前だけを示す */
function requireConfigString(value, path) {
	if (typeof value !== "string") throw configProtocolError(path, "a string", value);
	return value;
}
/** 設定の文字列の対応表を読む。メンバーの値も診断に出さない */
function parseConfigStringMap(value, path) {
	const object = requireConfigObject(value, path);
	const entries = [];
	for (const [key, member] of Object.entries(object)) entries.push([key, requireConfigString(member, `${path}.${key}`)]);
	return Object.fromEntries(entries);
}
/** フィールドを取り出す。存在しなければ失敗する */
function requireField(object, key, path) {
	const value = object[key];
	if (value === void 0) throw protocolError(`${path}.${key}`, "a required field", value);
	return value;
}
/** オブジェクトであることを確かめる */
function requireObject(value, path) {
	if (!isJsonObject$1(value)) throw protocolError(path, "an object", value);
	return value;
}
/** 配列であることを確かめる */
function requireArray(value, path) {
	if (!isJsonArray(value)) throw protocolError(path, "an array", value);
	return value;
}
/** 文字列であることを確かめる */
function requireString(value, path) {
	if (typeof value !== "string") throw protocolError(path, "a string", value);
	return value;
}
/** 真偽値であることを確かめる */
function requireBoolean(value, path) {
	if (typeof value !== "boolean") throw protocolError(path, "a boolean", value);
	return value;
}
/** 整数を number として読む。安全な範囲と整数であることを確かめる */
function requireInteger(value, path) {
	if (typeof value === "number" || typeof value === "bigint") {
		const integer = Number(value);
		if (Number.isSafeInteger(integer)) return integer;
	}
	throw protocolError(path, "a safe integer", value);
}
/** 32 bit の整数として読む */
function requireInt32(value, path) {
	const number = requireInteger(value, path);
	if (number < -(2 ** 31) || number > 2 ** 31 - 1) throw protocolError(path, "a 32-bit integer", value);
	return number;
}
/** JSON の整数を精度を落とさず読む */
function requireBigInt(value, path) {
	if (typeof value === "bigint") return value;
	return BigInt(requireInteger(value, path));
}
/** カタログの採番と保存した再送要求に共通の、非負の long の範囲を確認する */
function isNonNegativeLong(value) {
	return typeof value === "bigint" && value >= 0n && value <= 9223372036854775807n;
}
/** 連番と行 ID を v3 の long として検証する */
function requireNonNegativeLong(value, path) {
	const id = requireBigInt(value, path);
	if (!isNonNegativeLong(id)) throw protocolError(path, "non-negative long", id);
	return id;
}
/** 文字列の対応表を読む */
function parseStringMap(value, path) {
	const object = requireObject(value, path);
	const entries = [];
	for (const [key, member] of Object.entries(object)) entries.push([key, requireString(member, `${path}.${key}`)]);
	return Object.fromEntries(entries);
}
/** スキーマのフィールドを読む */
function parseSchemaField(value, path) {
	const object = requireObject(value, path);
	const { doc } = object;
	const initialDefault = object["initial-default"];
	const writeDefault = object["write-default"];
	return {
		id: requireInt32(requireField(object, "id", path), `${path}.id`),
		name: requireString(requireField(object, "name", path), `${path}.name`),
		required: requireBoolean(requireField(object, "required", path), `${path}.required`),
		type: requireField(object, "type", path),
		...doc === void 0 ? {} : { doc: requireString(doc, `${path}.doc`) },
		...initialDefault === void 0 ? {} : { initialDefault },
		...writeDefault === void 0 ? {} : { writeDefault }
	};
}
/** スキーマを読む */
function parseSchema(value, path) {
	const object = requireObject(value, path);
	if (requireString(requireField(object, "type", path), `${path}.type`) !== "struct") throw protocolError(`${path}.type`, "struct", object["type"]);
	const fields = requireArray(requireField(object, "fields", path), `${path}.fields`).map((field, index) => parseSchemaField(field, `${path}.fields[${index}]`));
	const schemaId = object["schema-id"];
	const identifierFieldIds = object["identifier-field-ids"];
	return {
		type: "struct",
		...schemaId === void 0 ? {} : { schemaId: requireInt32(schemaId, `${path}.schema-id`) },
		fields,
		...identifierFieldIds === void 0 ? {} : { identifierFieldIds: requireArray(identifierFieldIds, `${path}.identifier-field-ids`).map((fieldId, index) => requireInt32(fieldId, `${path}.identifier-field-ids[${index}]`)) }
	};
}
/** partition spec のフィールドを読む */
function parsePartitionField(value, path) {
	const object = requireObject(value, path);
	return {
		sourceId: requireInt32(requireField(object, "source-id", path), `${path}.source-id`),
		fieldId: requireInt32(requireField(object, "field-id", path), `${path}.field-id`),
		name: requireString(requireField(object, "name", path), `${path}.name`),
		transform: requireString(requireField(object, "transform", path), `${path}.transform`)
	};
}
/** partition spec を読む */
function parsePartitionSpec(value, path) {
	const object = requireObject(value, path);
	const fields = requireArray(requireField(object, "fields", path), `${path}.fields`).map((field, index) => parsePartitionField(field, `${path}.fields[${index}]`));
	const specId = object["spec-id"];
	return {
		...specId === void 0 ? {} : { specId: requireInt32(specId, `${path}.spec-id`) },
		fields
	};
}
/** スナップショットを読む */
function parseSnapshot(value, path) {
	const object = requireObject(value, path);
	const parentSnapshotId = object["parent-snapshot-id"];
	const schemaId = object["schema-id"];
	const firstRowId = object["first-row-id"];
	const addedRows = object["added-rows"];
	const keyId = object["key-id"];
	if (keyId !== void 0 && keyId !== null && (typeof keyId !== "string" || keyId === "")) throw protocolError(`${path}.key-id`, "a non-empty string", keyId);
	return {
		snapshotId: requireNonNegativeLong(requireField(object, "snapshot-id", path), `${path}.snapshot-id`),
		...parentSnapshotId === void 0 || parentSnapshotId === null ? {} : { parentSnapshotId: requireNonNegativeLong(parentSnapshotId, `${path}.parent-snapshot-id`) },
		sequenceNumber: requireNonNegativeLong(requireField(object, "sequence-number", path), `${path}.sequence-number`),
		timestampMs: requireBigInt(requireField(object, "timestamp-ms", path), `${path}.timestamp-ms`),
		manifestList: requireString(requireField(object, "manifest-list", path), `${path}.manifest-list`),
		summary: parseStringMap(requireField(object, "summary", path), `${path}.summary`),
		...schemaId === void 0 ? {} : { schemaId: requireInt32(schemaId, `${path}.schema-id`) },
		...firstRowId === void 0 || firstRowId === null ? {} : { firstRowId: requireNonNegativeLong(firstRowId, `${path}.first-row-id`) },
		...addedRows === void 0 || addedRows === null ? {} : { addedRows: requireNonNegativeLong(addedRows, `${path}.added-rows`) },
		...keyId === void 0 || keyId === null ? {} : { keyId: requireString(keyId, `${path}.key-id`) }
	};
}
/** カタログの設定を読む */
function parseCatalogConfig(value) {
	const object = requireConfigObject(value, "config");
	const { defaults } = object;
	const { overrides } = object;
	const { endpoints } = object;
	const idempotencyKeyLifetime = object["idempotency-key-lifetime"];
	return {
		defaults: defaults === void 0 ? {} : parseConfigStringMap(defaults, "config.defaults"),
		overrides: overrides === void 0 ? {} : parseConfigStringMap(overrides, "config.overrides"),
		...endpoints === void 0 ? {} : { endpoints: requireConfigArray(endpoints, "config.endpoints").map((endpoint, index) => requireConfigString(endpoint, `config.endpoints[${index}]`)) },
		...idempotencyKeyLifetime === void 0 ? {} : { idempotencyKeyLifetime: requireConfigString(idempotencyKeyLifetime, "config.idempotency-key-lifetime") }
	};
}
/** ローカルで生成した metadata を、カタログ応答と同じ精度で読み込む */
function parseTableMetadataBytes(bytes) {
	return parseTableMetadata(parseJson(new TextDecoder().decode(bytes)));
}
/** テーブルの metadata を読む */
function parseTableMetadata(value) {
	const object = requireObject(value, "metadata");
	const formatVersion = requireInteger(requireField(object, "format-version", "metadata"), "metadata.format-version");
	if (formatVersion !== 3) throw protocolError("metadata.format-version", "3", formatVersion);
	const tableUuid = requireField(object, "table-uuid", "metadata");
	if (!isUuid(tableUuid)) throw protocolError("metadata.table-uuid", "a UUID", tableUuid);
	const currentSnapshotIdValue = object["current-snapshot-id"];
	let currentSnapshotId = null;
	if (currentSnapshotIdValue !== void 0 && currentSnapshotIdValue !== null) {
		const snapshotId = requireBigInt(currentSnapshotIdValue, "metadata.current-snapshot-id");
		if (snapshotId !== -1n) currentSnapshotId = requireNonNegativeLong(snapshotId, "metadata.current-snapshot-id");
	}
	const propertiesValue = object["properties"];
	const snapshotsValue = object["snapshots"];
	const snapshots = snapshotsValue === void 0 ? [] : requireArray(snapshotsValue, "metadata.snapshots").map((snapshot, index) => parseSnapshot(snapshot, `metadata.snapshots[${index}]`));
	const encryptionKeys = object["encryption-keys"];
	const hasEncryptionKeys = (encryptionKeys === void 0 || encryptionKeys === null ? [] : requireArray(encryptionKeys, "metadata.encryption-keys")).length > 0 || snapshots.some((snapshot) => snapshot.keyId !== void 0);
	return {
		formatVersion,
		tableUuid,
		location: requireString(requireField(object, "location", "metadata"), "metadata.location"),
		lastSequenceNumber: requireNonNegativeLong(requireField(object, "last-sequence-number", "metadata"), "metadata.last-sequence-number"),
		nextRowId: requireNonNegativeLong(requireField(object, "next-row-id", "metadata"), "metadata.next-row-id"),
		currentSnapshotId,
		snapshots,
		currentSchemaId: requireInt32(requireField(object, "current-schema-id", "metadata"), "metadata.current-schema-id"),
		schemas: requireArray(requireField(object, "schemas", "metadata"), "metadata.schemas").map((schema, index) => parseSchema(schema, `metadata.schemas[${index}]`)),
		partitionSpecs: requireArray(requireField(object, "partition-specs", "metadata"), "metadata.partition-specs").map((spec, index) => parsePartitionSpec(spec, `metadata.partition-specs[${index}]`)),
		defaultSpecId: requireInt32(requireField(object, "default-spec-id", "metadata"), "metadata.default-spec-id"),
		properties: propertiesValue === void 0 ? {} : parseStringMap(propertiesValue, "metadata.properties"),
		...hasEncryptionKeys ? { hasEncryptionKeys: true } : {}
	};
}
/** ストレージの認証情報を読む */
function parseStorageCredential(value, path) {
	const object = requireConfigObject(value, path);
	return {
		prefix: requireConfigString(requireField(object, "prefix", path), `${path}.prefix`),
		config: parseConfigStringMap(requireField(object, "config", path), `${path}.config`)
	};
}
/** テーブルを読み込んだ結果を読む */
function parseLoadTableResult(value) {
	const object = requireConfigObject(value, "loadTable");
	const metadataLocationValue = object["metadata-location"];
	let metadataLocation = null;
	if (metadataLocationValue !== void 0 && metadataLocationValue !== null) metadataLocation = requireConfigString(metadataLocationValue, "loadTable.metadata-location");
	const configValue = object["config"];
	const credentialsValue = object["storage-credentials"];
	return {
		metadataLocation,
		metadata: parseTableMetadata(requireField(object, "metadata", "loadTable")),
		config: configValue === void 0 ? {} : parseConfigStringMap(configValue, "loadTable.config"),
		storageCredentials: credentialsValue === void 0 ? [] : requireConfigArray(credentialsValue, "loadTable.storage-credentials").map((credential, index) => parseStorageCredential(credential, `loadTable.storage-credentials[${index}]`))
	};
}
/** updateTable の結果を読む */
function parseCommitTableResponse(value) {
	const object = requireObject(value, "commitTable");
	return {
		metadataLocation: requireString(requireField(object, "metadata-location", "commitTable"), "commitTable.metadata-location"),
		metadata: parseTableMetadata(requireField(object, "metadata", "commitTable"))
	};
}
/** スキーマのフィールドを JSON にする */
function schemaFieldToJson(field) {
	return jsonObjectOf({
		id: field.id,
		name: field.name,
		required: field.required,
		type: field.type,
		doc: field.doc,
		"initial-default": field.initialDefault,
		"write-default": field.writeDefault
	});
}
/** スキーマを JSON にする */
function schemaToJson(schema) {
	return jsonObjectOf({
		type: "struct",
		"schema-id": schema.schemaId,
		fields: schema.fields.map(schemaFieldToJson),
		"identifier-field-ids": schema.identifierFieldIds
	});
}
/** partition spec のフィールドを JSON にする */
function partitionFieldToJson(field) {
	return jsonObjectOf({
		"source-id": field.sourceId,
		"field-id": field.fieldId,
		name: field.name,
		transform: field.transform
	});
}
/** partition spec を JSON にする */
function partitionSpecToJson(spec) {
	return jsonObjectOf({
		"spec-id": spec.specId,
		fields: spec.fields.map(partitionFieldToJson)
	});
}
/** スナップショットを JSON にする */
function snapshotToJson(snapshot) {
	return jsonObjectOf({
		"snapshot-id": snapshot.snapshotId,
		"parent-snapshot-id": snapshot.parentSnapshotId,
		"sequence-number": snapshot.sequenceNumber,
		"timestamp-ms": snapshot.timestampMs,
		"manifest-list": snapshot.manifestList,
		summary: snapshot.summary,
		"schema-id": snapshot.schemaId,
		"first-row-id": snapshot.firstRowId,
		"added-rows": snapshot.addedRows
	});
}
/** テーブルを作る要求を JSON にする */
function createTableRequestToJson(request) {
	const version = request.properties?.["format-version"];
	if (version !== void 0 && version !== "3") throw protocolError("properties.format-version", "3", version);
	return jsonObjectOf({
		name: request.name,
		location: request.location,
		schema: schemaToJson(request.schema),
		"partition-spec": request.partitionSpec === void 0 ? void 0 : partitionSpecToJson(request.partitionSpec),
		properties: {
			...request.properties,
			"format-version": "3"
		}
	});
}
/** 更新を JSON にする */
function updateToJson(update) {
	switch (update.action) {
		case "add-schema": return jsonObjectOf({
			action: "add-schema",
			schema: schemaToJson(update.schema)
		});
		case "set-current-schema": return jsonObjectOf({
			action: "set-current-schema",
			"schema-id": update.schemaId
		});
		case "add-spec": return jsonObjectOf({
			action: "add-spec",
			spec: partitionSpecToJson(update.spec)
		});
		case "set-default-spec": return jsonObjectOf({
			action: "set-default-spec",
			"spec-id": update.specId
		});
		case "add-snapshot": return jsonObjectOf({
			action: "add-snapshot",
			snapshot: snapshotToJson(update.snapshot)
		});
		case "set-snapshot-ref": return jsonObjectOf({
			action: "set-snapshot-ref",
			"ref-name": update.refName,
			"snapshot-id": update.snapshotId,
			type: update.type,
			"max-ref-age-ms": update.maxRefAgeMs,
			"max-snapshot-age-ms": update.maxSnapshotAgeMs,
			"min-snapshots-to-keep": update.minSnapshotsToKeep
		});
		case "set-properties": return jsonObjectOf({
			action: "set-properties",
			updates: update.updates
		});
		case "remove-properties": return jsonObjectOf({
			action: "remove-properties",
			removals: [...update.removals]
		});
	}
}
/** requirement を JSON にする */
function requirementToJson(requirement) {
	switch (requirement.type) {
		case "assert-table-uuid": return jsonObjectOf({
			type: "assert-table-uuid",
			uuid: requirement.uuid
		});
		case "assert-ref-snapshot-id": return jsonObjectOf({
			type: "assert-ref-snapshot-id",
			ref: requirement.ref,
			"snapshot-id": requirement.snapshotId
		});
		case "assert-current-schema-id": return jsonObjectOf({
			type: "assert-current-schema-id",
			"current-schema-id": requirement.currentSchemaId
		});
		case "assert-default-spec-id": return jsonObjectOf({
			type: "assert-default-spec-id",
			"default-spec-id": requirement.defaultSpecId
		});
	}
}
/** updateTable の要求を JSON にする */
function commitTableRequestToJson(request) {
	return jsonObjectOf({
		requirements: request.requirements.map(requirementToJson),
		updates: request.updates.map(updateToJson)
	});
}
// src/remote/uri.ts
/** パーセントエンコードへ書き換える文字 */
const RESERVED_IN_COMPONENT = /[!'()*]/gu;
/** UTF-16 のコード単位を 16 進数にするときの基数 */
const HEX_RADIX = 16;
/**
* 1 つのパスセグメントまたはクエリの値をエンコードする
*
* スラッシュもエンコードする。パス全体を組み立てるときは、呼び出し側が
* セグメントの間へスラッシュを入れる。
*/
function encodePathSegment(value) {
	return encodeURIComponent(value).replaceAll(RESERVED_IN_COMPONENT, (character) => {
		const code = character.codePointAt(0);
		if (code === void 0) throw new TypeError(`invalid character in URI component: character=${character}`);
		return `%${code.toString(HEX_RADIX).toUpperCase()}`;
	});
}
/** クエリの値をエンコードする。パスセグメントと同じ規則を使う */
function encodeQueryValue(value) {
	return encodePathSegment(value);
}
/** S3 のオブジェクトキーを、スラッシュを保ったままパスへ入れる形にする */
function encodeObjectKey(key) {
	return key.split("/").map((part) => encodePathSegment(part)).join("/");
}
/**
* 名前空間のレベルをパスに入れる形にする
*
* Iceberg REST では、名前空間のレベルを 0x1F で区切る。パスでは %1F として送る。
* 各レベルは個別にエンコードする。
*/
function encodeNamespacePath(namespace) {
	return namespace.map((part) => encodePathSegment(part)).join("%1F");
}
// src/remote/iceberg_rest_catalog.ts
/** カタログの HTTP の要求が失敗したことを表す例外 */
var IcebergRestCatalogError = class extends Error {
	/** HTTP の状態 */
	status;
	/** Iceberg のエラー応答の type。取れない場合は undefined */
	errorType;
	/** Iceberg のエラー応答の code。取れない場合は undefined */
	errorCode;
	/** 状態から分類した種類 */
	kind;
	constructor(status, kind, errorType, errorCode, message) {
		super(message);
		this.name = "IcebergRestCatalogError";
		this.status = status;
		this.kind = kind;
		this.errorType = errorType;
		this.errorCode = errorCode;
	}
};
/** HTTP の状態からエラーの種類を決める */
function kindOfStatus(status) {
	if (status === 400 || status === 422) return "invalid";
	if (status === 401) return "unauthorized";
	if (status === 403) return "forbidden";
	if (status === 404) return "notFound";
	if (status === 409) return "conflict";
	if (status >= 500) return "server";
	return "unknown";
}
/** エラー応答の JSON から値を取り出す。読めない場合は空を返す */
function errorBodyOf(text) {
	if (text === "") return {};
	let value;
	try {
		value = parseJson(text);
	} catch {
		return {};
	}
	if (!isJsonObject(value)) return {};
	const { error } = value;
	if (!isJsonObject(error)) return {};
	const { message } = error;
	const { type } = error;
	const { code } = error;
	return {
		...typeof message === "string" ? { message } : {},
		...typeof type === "string" ? { type } : {},
		...typeof code === "string" ? { code } : {}
	};
}
/** JSON の値がオブジェクトかどうか */
function isJsonObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** 失敗した応答から例外を作る */
function icebergRestCatalogErrorOfResponse(status, text) {
	const body = errorBodyOf(text);
	const kind = kindOfStatus(status);
	const details = [
		`status=${status}`,
		...body.type === void 0 ? [] : [`type=${body.type}`],
		...body.message === void 0 ? [] : [`message=${body.message}`]
	].join(", ");
	return new IcebergRestCatalogError(status, kind, body.type, body.code, `REST catalog request failed: ${details}`);
}
/** カタログの URI を、末尾のスラッシュを除いた絶対 URL にする */
function icebergRestCatalogBaseUri(uri) {
	const url = new URL(uri);
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError(`unsupported catalog URI protocol: protocol=${url.protocol}`);
	if (url.search !== "" || url.hash !== "") throw new TypeError("catalog URI must not have a query or fragment");
	const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
	return `${url.origin}${path}`;
}
/** prefix 付きのエンドポイントの URL を作る */
function icebergRestCatalogUrl(baseUri, prefix, path) {
	const trimmedPrefix = prefix.replaceAll(/^\/+|\/+$/gu, "");
	return `${baseUri}/v1/${trimmedPrefix === "" ? "" : `${trimmedPrefix}/`}${path}`;
}
/** 設定を取得するエンドポイントの URL を作る */
function icebergRestCatalogConfigUrl(baseUri, warehouse) {
	return `${baseUri}/v1/config${warehouse === void 0 ? "" : `?warehouse=${encodeQueryValue(warehouse)}`}`;
}
/** 名前空間の指定を検査する */
function validateNamespace(namespace) {
	if (!Array.isArray(namespace) || namespace.length === 0) throw new TypeError("namespace must have at least one level");
	for (const part of namespace) if (typeof part !== "string" || part === "") throw new TypeError("namespace levels must be non-empty strings");
}
/** テーブル名を検査する */
function validateTableName(table) {
	if (typeof table !== "string" || table === "") throw new TypeError("table name must not be empty");
}
/** Iceberg REST Catalog のクライアント */
var IcebergRestCatalogClient = class IcebergRestCatalogClient {
	#baseUri;
	#warehouse;
	#auth;
	#fetch;
	#signal;
	#prefix = "";
	#config = {
		defaults: {},
		overrides: {}
	};
	constructor(options) {
		this.#baseUri = icebergRestCatalogBaseUri(options.uri);
		this.#warehouse = options.warehouse;
		this.#auth = options.auth;
		this.#fetch = options.fetch ?? defaultFetch;
		this.#signal = options.signal;
	}
	/**
	* カタログに接続し、設定を取得する
	*
	* /v1/config の overrides にある prefix と URI を、以降の要求に使う。
	*/
	static async connect(options) {
		const client = new IcebergRestCatalogClient(options);
		await client.#refreshConfig();
		return client;
	}
	/** サーバーが返した設定 */
	get config() {
		return this.#config;
	}
	/** 設定を取得して prefix と URI を反映する */
	async #refreshConfig() {
		const url = icebergRestCatalogConfigUrl(this.#baseUri, this.#warehouse);
		const response = await this.#send("GET", url);
		const config = parseCatalogConfig(await this.#readJson(response));
		this.#config = config;
		const prefix = config.overrides["prefix"] ?? config.defaults["prefix"];
		if (prefix !== void 0) this.#prefix = prefix.replaceAll(/^\/+|\/+$/gu, "");
		const { uri } = config.overrides;
		if (uri !== void 0) this.#baseUri = icebergRestCatalogBaseUri(uri);
	}
	/** 設定の取得後に、prefix 付きのエンドポイントの URL を作る */
	#urlOf(path) {
		return icebergRestCatalogUrl(this.#baseUri, this.#prefix, path);
	}
	/** 名前空間のパスを作る */
	#namespacePath(namespace) {
		return `namespaces/${encodeNamespacePath(namespace)}`;
	}
	/** テーブルのパスを作る */
	#tablePath(namespace, table) {
		return `${this.#namespacePath(namespace)}/tables/${encodePathSegment(table)}`;
	}
	/** 応答の本文を JSON として読む */
	async #readJson(response) {
		const text = await response.text();
		try {
			return parseJson(text);
		} catch (error) {
			throw new IcebergRestProtocolError(`catalog response is not valid JSON: status=${response.status}, cause=${error instanceof Error ? error.message : String(error)}`);
		}
	}
	/** リクエストを送る。失敗した応答は IcebergRestCatalogError にする */
	async #send(method, url, body, extraHeaders = {}) {
		let headers = {
			accept: "application/json",
			...extraHeaders
		};
		if (body !== void 0) headers = {
			...headers,
			"content-type": "application/json"
		};
		if (this.#auth !== void 0) {
			const request = {
				method,
				url,
				headers,
				...body === void 0 ? {} : { body }
			};
			const authHeaders = await this.#auth.authorize(request);
			headers = {
				...headers,
				...authHeaders
			};
		}
		const response = await this.#fetch(url, {
			method,
			headers,
			...body === void 0 ? {} : { body },
			...this.#signal === void 0 ? {} : { signal: this.#signal }
		});
		if (!response.ok) {
			const text = method === "HEAD" ? "" : await response.text();
			throw icebergRestCatalogErrorOfResponse(response.status, text);
		}
		return response;
	}
	/** 名前空間が存在するか */
	async namespaceExists(namespace) {
		validateNamespace(namespace);
		const url = this.#urlOf(this.#namespacePath(namespace));
		try {
			await this.#send("HEAD", url);
			return true;
		} catch (error) {
			if (error instanceof IcebergRestCatalogError && error.status === 404) return false;
			throw error;
		}
	}
	/** 名前空間を作る */
	async createNamespace(namespace, properties = {}) {
		validateNamespace(namespace);
		const body = stringifyJson({
			namespace: [...namespace],
			...Object.keys(properties).length === 0 ? {} : { properties }
		});
		await this.#send("POST", this.#urlOf("namespaces"), body);
	}
	/** テーブルを読み込む */
	async loadTable(namespace, table, options = {}) {
		validateNamespace(namespace);
		validateTableName(table);
		const extraHeaders = options.accessDelegation === void 0 ? {} : { "x-iceberg-access-delegation": options.accessDelegation };
		const response = await this.#send("GET", this.#urlOf(this.#tablePath(namespace, table)), void 0, extraHeaders);
		return parseLoadTableResult(await this.#readJson(response));
	}
	/** テーブルを作る */
	async createTable(namespace, request) {
		validateNamespace(namespace);
		const response = await this.#send("POST", this.#urlOf(`${this.#namespacePath(namespace)}/tables`), stringifyJson(createTableRequestToJson(request)));
		return parseLoadTableResult(await this.#readJson(response));
	}
	/** テーブルを更新する */
	async updateTable(namespace, table, request, options = {}) {
		validateNamespace(namespace);
		validateTableName(table);
		const extraHeaders = options.idempotencyKey === void 0 ? {} : { "idempotency-key": options.idempotencyKey };
		const response = await this.#send("POST", this.#urlOf(this.#tablePath(namespace, table)), stringifyJson(commitTableRequestToJson(request)), extraHeaders);
		return parseCommitTableResponse(await this.#readJson(response));
	}
};
// src/remote/push_errors.ts
/**
* 保存済みの送信状態がそのままでは使えず、宛先の状態のリセットが必要であることを表す
*
* 保存形式の移行は行わない。利用者が store.resetPushState(options) を呼んで状態を消し、
* 初回の送信としてやり直す。
*/
var PushStateResetRequiredError = class extends Error {
	name = "PushStateResetRequiredError";
	constructor(message, options) {
		super(`${message}; reset the push state with store.resetPushState(options) before pushing`, options);
	}
};
// src/remote/push_state.ts
/** データベースの名前。ローカルカタログの `ake-<directory>` と衝突しないようにする */
const DATABASE_NAME = "ake:remote-push";
/**
* データベースの版
*
* 保存形式の互換性は保証しない。読めない状態は移行せず、リセットが必要なものとして扱う。
* object store の構成を変えるときだけ上げる。レコードの形だけが変わるときは上げない。
*/
const DATABASE_VERSION = 1;
/** 状態を入れるオブジェクトストアの名前 */
const STORE_NAME = "states";
/** トランザクションの完了を待つ */
function transactionDone(transaction) {
	const { promise, resolve, reject } = Promise.withResolvers();
	transaction.addEventListener("complete", () => {
		resolve();
	}, { once: true });
	transaction.addEventListener("error", () => {
		reject(transaction.error ?? /* @__PURE__ */ new Error("indexeddb transaction failed"));
	}, { once: true });
	transaction.addEventListener("abort", () => {
		reject(transaction.error ?? /* @__PURE__ */ new Error("indexeddb transaction aborted"));
	}, { once: true });
	return promise;
}
/** リクエストの結果を待つ */
function requestResult(request) {
	const { promise, resolve, reject } = Promise.withResolvers();
	request.addEventListener("success", () => {
		resolve(request.result);
	}, { once: true });
	request.addEventListener("error", () => {
		reject(request.error ?? /* @__PURE__ */ new Error("indexeddb request failed"));
	}, { once: true });
	return promise;
}
/** 値がオブジェクトかどうかを返す */
function isRecord$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** partition field の ID はカラムの予約範囲を持たない、正の 32 ビット符号付き整数 */
function isValidPartitionFieldId(value) {
	return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 0x7fffffff;
}
/** 列と partition field の ID 空間を混ぜず、それぞれの対応が 1 対 1 か確かめる */
function isIdMapping(value, valid) {
	if (!Array.isArray(value) || value.length === 0) return false;
	const local = /* @__PURE__ */ new Set();
	const remote = /* @__PURE__ */ new Set();
	for (const pair of value) {
		if (!isRecord$1(pair)) return false;
		const { localId, remoteId } = pair;
		if (!valid(localId) || !valid(remoteId) || local.has(localId) || remote.has(remoteId)) return false;
		local.add(localId);
		remote.add(remoteId);
	}
	return true;
}
/** 保存していなかった ID を現在の列名から推測して補うことはしない */
function isPushBinding(value) {
	if (!isRecord$1(value)) return false;
	const { localTableUuid, remoteTableUuid, fields, partitionFields } = value;
	if (!isUuid(localTableUuid) || !isUuid(remoteTableUuid) || !isIdMapping(fields, isValidFieldId) || !isIdMapping(partitionFields, isValidPartitionFieldId) || fields.length < 2 || fields.at(-1)?.["name"] !== "_ake_partition_start") return false;
	const names = /* @__PURE__ */ new Set();
	for (const { name } of fields) {
		if (typeof name !== "string" || name === "" || names.has(name)) return false;
		names.add(name);
	}
	return partitionFields.every(({ sourceId, transform }) => {
		const source = fields.find((field) => field.localId === sourceId);
		const parsed = typeof transform === "string" ? partitionTransformOf(transform) : void 0;
		return source !== void 0 && parsed !== void 0 && isTimeTransform(parsed) === (source["name"] === "_ake_partition_start");
	});
}
/** 差分計算の前提となるファイル一覧の欠落や重複を検出する */
function isFileList(value) {
	if (!Array.isArray(value) || value.length === 0) return false;
	const seen = /* @__PURE__ */ new Set();
	for (const file of value) {
		if (typeof file !== "string" || file === "" || seen.has(file)) return false;
		seen.add(file);
	}
	return true;
}
/** 完了した push の状態かどうかを返す */
function isCompletedPush(value, tableUuid) {
	if (!isRecord$1(value)) return false;
	return typeof value["created"] === "boolean" && isFileList(value["files"]) && isNonNegativeLong(value["localSnapshotId"]) && isNonNegativeLong(value["remoteSnapshotId"]) && value["tableUuid"] === tableUuid && typeof value["location"] === "string" && value["location"] !== "";
}
/** カタログが返す過去の snapshot と違い、再送するのは必ず v3 の追記である */
function isAppendSnapshot(value) {
	if (!isRecord$1(value)) return false;
	const { snapshotId, parentSnapshotId, schemaId, sequenceNumber, timestampMs, manifestList, summary, firstRowId, addedRows } = value;
	return isNonNegativeLong(snapshotId) && (parentSnapshotId === void 0 || isNonNegativeLong(parentSnapshotId)) && typeof schemaId === "number" && Number.isInteger(schemaId) && schemaId >= 0 && schemaId <= 0x7fffffff && isNonNegativeLong(sequenceNumber) && sequenceNumber > 0n && isNonNegativeLong(timestampMs) && typeof manifestList === "string" && manifestList.startsWith("s3://") && manifestList.length > 5 && isRecord$1(summary) && summary["operation"] === "append" && Object.values(summary).every((entry) => typeof entry === "string") && isNonNegativeLong(firstRowId) && isNonNegativeLong(addedRows) && isNonNegativeLong(firstRowId + addedRows);
}
/** 保留中の操作と再送する本文が、同じテーブルと snapshot を指すか確かめる */
function isPendingPush(value, tableUuid) {
	if (!isCompletedPush(value, tableUuid)) return false;
	const idempotencyKey = Reflect.get(value, "idempotencyKey");
	const request = Reflect.get(value, "request");
	if (!isUuid(idempotencyKey) || !isRecord$1(request)) return false;
	const { requirements, updates } = request;
	if (!Array.isArray(requirements) || requirements.length !== 4 || !Array.isArray(updates) || updates.length !== 2) return false;
	const [uuid, parent, schema, spec] = requirements;
	const [add, main] = updates;
	return isRecord$1(uuid) && uuid["type"] === "assert-table-uuid" && uuid["uuid"] === tableUuid && isRecord$1(parent) && parent["type"] === "assert-ref-snapshot-id" && parent["ref"] === "main" && (parent["snapshotId"] === null || isNonNegativeLong(parent["snapshotId"])) && parent["snapshotId"] !== value.remoteSnapshotId && isRecord$1(schema) && schema["type"] === "assert-current-schema-id" && isRecord$1(spec) && spec["type"] === "assert-default-spec-id" && spec["defaultSpecId"] === 0 && isRecord$1(add) && add["action"] === "add-snapshot" && isAppendSnapshot(add["snapshot"]) && add["snapshot"].snapshotId === value.remoteSnapshotId && add["snapshot"].parentSnapshotId === (parent["snapshotId"] ?? void 0) && add["snapshot"].schemaId === schema["currentSchemaId"] && isRecord$1(main) && main["action"] === "set-snapshot-ref" && main["refName"] === "main" && main["type"] === "branch" && main["minSnapshotsToKeep"] === void 0 && main["maxSnapshotAgeMs"] === void 0 && main["maxRefAgeMs"] === void 0 && main["snapshotId"] === value.remoteSnapshotId;
}
/**
* 応答を失った追記が main に取り込まれたかを調べる。
*
* Idempotency-Key の保持期間が過ぎると、成功済みの操作を再送しても競合になる。
* 競合応答や配列上の位置だけで未反映とは判断せず、親を辿って同じ版を確かめる。
* 履歴が失われていて成功と失敗を区別できないときは、二重追記を避けるため停止する。
*/
function pendingCommitStatus(metadata, pending) {
	const byId = new Map(metadata.snapshots.map((snapshot) => [snapshot.snapshotId, snapshot]));
	if (byId.size !== metadata.snapshots.length) throw new Error(`cannot resolve pending snapshot: expected=unique snapshot IDs, actual=${byId.size} distinct IDs for ${metadata.snapshots.length} snapshots`);
	let id = metadata.currentSnapshotId ?? void 0;
	const recorded = byId.has(pending.snapshotId);
	if (!recorded && id === pending.parentSnapshotId && (id === void 0 || byId.has(id)) && metadata.lastSequenceNumber + 1n === pending.sequenceNumber) {
		if (pending.firstRowId !== metadata.nextRowId) throw new Error(`pending snapshot first row id differs: expected=${metadata.nextRowId}, actual=${String(pending.firstRowId)}`);
		return metadata.currentSchemaId === pending.schemaId ? "retry" : "conflict";
	}
	while (id !== void 0) {
		const snapshot = byId.get(id);
		if (snapshot === void 0) break;
		byId.delete(id);
		if (snapshot.snapshotId === pending.snapshotId) {
			if (snapshot.manifestList === pending.manifestList && snapshot.parentSnapshotId === pending.parentSnapshotId && snapshot.sequenceNumber === pending.sequenceNumber && snapshot.firstRowId === pending.firstRowId && snapshot.addedRows === pending.addedRows) return "committed";
			break;
		}
		if (!recorded && snapshot.sequenceNumber === pending.sequenceNumber && snapshot.parentSnapshotId === pending.parentSnapshotId) return "conflict";
		id = snapshot.parentSnapshotId;
	}
	throw new PushStateResetRequiredError(`cannot resolve pending snapshot: expected=${pending.snapshotId} on main or a known conflict, actual current=${String(metadata.currentSnapshotId)}; the pending request is kept, and initializing discards it and may duplicate rows`);
}
/**
* 前回の push のスナップショットが、現在の main の祖先にあるかを調べる
*
* 期限切れや履歴の欠落で判定できない場合は "unknown" を返す。main から外れていると
* 確認できた場合だけ "removed" を返す。removed は main の巻き戻しや、別の main への
* 差し替えを意味する。
*/
function lastPushStatus(metadata, lastSnapshotId) {
	const byId = new Map(metadata.snapshots.map((snapshot) => [snapshot.snapshotId, snapshot]));
	if (byId.size !== metadata.snapshots.length) throw new Error(`cannot verify the last pushed snapshot: expected=unique snapshot IDs, actual=${byId.size} distinct IDs for ${metadata.snapshots.length} snapshots`);
	if (metadata.currentSnapshotId === lastSnapshotId) return "present";
	if (metadata.currentSnapshotId === null) return "removed";
	let id = metadata.currentSnapshotId ?? void 0;
	const visited = /* @__PURE__ */ new Set();
	while (id !== void 0) {
		if (visited.has(id)) return "unknown";
		visited.add(id);
		const snapshot = byId.get(id);
		if (snapshot === void 0) return "unknown";
		if (snapshot.snapshotId === lastSnapshotId) return "present";
		id = snapshot.parentSnapshotId;
	}
	return byId.has(lastSnapshotId) ? "removed" : "unknown";
}
/** 状態のキーや要求本文には接続先が含まれるため、壊れた項目と値の種別だけを示す */
function invalidState(field, expected, value) {
	return /* @__PURE__ */ new Error(`invalid remote push state: ${field}: expected=${expected}, actual=${value === void 0 ? "missing" : `invalid ${typeof value}`}`);
}
/** 保存時と読み出し時に、差分の計算と再送に必要な条件を同じ順序で確かめる */
function assertPushState(value) {
	if (!isRecord$1(value)) throw invalidState("state", "object", value);
	const { writerId, binding, last, pending } = value;
	if (!isUuid(writerId)) throw invalidState("writerId", "UUID", writerId);
	if (!isPushBinding(binding)) throw invalidState("binding", "table UUIDs and field ID mappings", binding);
	if (last !== void 0 && !isCompletedPush(last, binding.remoteTableUuid)) throw invalidState("last", "completed push for the bound table", last);
	if (pending === void 0) return;
	if (!isPendingPush(pending, binding.remoteTableUuid)) throw invalidState("pending", "append request for the bound table", pending);
	if (last !== void 0) {
		const files = new Set(pending.files);
		if (files.size <= last.files.length || !last.files.every((file) => files.has(file))) throw new Error(`invalid remote push state: pending.files: expected=all ${last.files.length} previous files and new files, actual=${files.size} files without a valid increment`);
		if (pending.localSnapshotId === last.localSnapshotId || pending.remoteSnapshotId === last.remoteSnapshotId) throw new Error(`invalid remote push state: pending: expected=new snapshot IDs, actual=previous local or remote ID`);
	}
}
/** データベースを開く。無ければ作る */
function openPushStateDatabase() {
	const { promise, resolve, reject } = Promise.withResolvers();
	const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
	request.addEventListener("upgradeneeded", () => {
		const database = request.result;
		if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: "id" });
	});
	request.addEventListener("success", () => {
		resolve(request.result);
	}, { once: true });
	request.addEventListener("error", () => {
		reject(request.error ?? /* @__PURE__ */ new Error("indexeddb open failed"));
	}, { once: true });
	request.addEventListener("blocked", () => {
		reject(/* @__PURE__ */ new Error("indexeddb open is blocked by another connection"));
	}, { once: true });
	return promise;
}
/**
* ディレクトリの push 状態をすべて削除する
*
* データベースが無い場合は作らない。キーは JSON の配列で、先頭がディレクトリである。
* 壊れたキーは対象にしない。
*/
async function deletePushStatesForDirectory(directory) {
	if (!(await indexedDB.databases()).some((database) => database.name === DATABASE_NAME)) return;
	const database = await openPushStateDatabase();
	try {
		const read = database.transaction(STORE_NAME, "readonly");
		const keys = await requestResult(read.objectStore(STORE_NAME).getAllKeys());
		await transactionDone(read);
		const targets = keys.filter((key) => typeof key === "string" && pushStateKeyHasDirectory(key, directory));
		if (targets.length === 0) return;
		const write = database.transaction(STORE_NAME, "readwrite", { durability: "strict" });
		const store = write.objectStore(STORE_NAME);
		for (const key of targets) store.delete(key);
		await transactionDone(write);
	} finally {
		database.close();
	}
}
/** 保存キーの先頭のディレクトリが一致するかを返す。壊れたキーは対象にしない */
function pushStateKeyHasDirectory(key, directory) {
	try {
		const parsed = JSON.parse(key);
		return Array.isArray(parsed) && parsed[0] === directory;
	} catch {
		return false;
	}
}
/** IndexedDB に push の状態を保存する */
var IndexedDbPushStateStore = class {
	#database;
	/** データベースを開く */
	#open() {
		if (this.#database === void 0) {
			const opening = openPushStateDatabase();
			this.#database = opening;
			(async () => {
				try {
					await opening;
				} catch {
					if (this.#database === opening) this.#database = void 0;
				}
			})();
		}
		return this.#database;
	}
	async get(id) {
		const transaction = (await this.#open()).transaction(STORE_NAME, "readonly");
		const value = await requestResult(transaction.objectStore(STORE_NAME).get(id));
		await transactionDone(transaction);
		if (value === void 0) return;
		try {
			assertPushState(value);
		} catch (error) {
			throw new PushStateResetRequiredError(error instanceof Error ? error.message : String(error), { cause: error });
		}
		return value;
	}
	/** 保存されている状態のキーをすべて返す */
	async listKeys() {
		const transaction = (await this.#open()).transaction(STORE_NAME, "readonly");
		const keys = await requestResult(transaction.objectStore(STORE_NAME).getAllKeys());
		await transactionDone(transaction);
		return keys.filter((key) => typeof key === "string");
	}
	async put(id, state) {
		assertPushState(state);
		const transaction = (await this.#open()).transaction(STORE_NAME, "readwrite", { durability: "strict" });
		const stored = {
			...state,
			id
		};
		transaction.objectStore(STORE_NAME).put(stored);
		await transactionDone(transaction);
	}
	/** 状態を削除する */
	async delete(id) {
		const transaction = (await this.#open()).transaction(STORE_NAME, "readwrite", { durability: "strict" });
		transaction.objectStore(STORE_NAME).delete(id);
		await transactionDone(transaction);
	}
};
// src/remote/field_ids.ts
/** 入れ子の型に含まれる既定値や大きな整数を展開せず、型名だけを診断に使う */
function typeNameOf(type) {
	if (typeof type === "string") return type;
	if (type !== null && typeof type === "object" && "type" in type && typeof type["type"] === "string") return type["type"];
	return type === void 0 ? "missing" : "invalid";
}
/** ローカルとリモートの両方で、push が扱える定義かを確かめる */
function tableShapeOf(metadata) {
	if (metadata.hasEncryptionKeys === true || metadata.snapshots.some((snapshot) => snapshot.keyId !== void 0)) throw new IcebergRestProtocolError("encrypted remote iceberg tables are not supported");
	const matches = metadata.schemas.filter((candidate) => candidate.schemaId === metadata.currentSchemaId);
	const [schema] = matches;
	if (matches.length !== 1 || schema === void 0) throw new Error(`iceberg metadata must have a unique current schema: schema-id=${metadata.currentSchemaId}, expected=1, actual=${matches.length}`);
	const start = schema.fields.at(-1);
	if (start?.name !== "_ake_partition_start" || start.type !== "timestamptz" || start.required) {
		const actual = start === void 0 ? "missing" : `${start.name}:${typeNameOf(start.type)}:${start.required ? "required" : "optional"}`;
		throw new Error(`table schema must end with the Ake partition column: expected=${PARTITION_COLUMN_NAME}:timestamptz:optional, actual=${actual}`);
	}
	const names = /* @__PURE__ */ new Map();
	const seen = /* @__PURE__ */ new Set();
	for (const field of schema.fields) {
		if (!isValidFieldId(field.id) || names.has(field.id)) throw new Error(`table schema has an invalid field id: field=${field.name}, id=${String(field.id)}`);
		if (field.name === "" || seen.has(field.name)) throw new Error(`table schema has an invalid field name: field=${field.name}`);
		seen.add(field.name);
		names.set(field.id, field.name);
	}
	const [partitionSpec] = metadata.partitionSpecs;
	if (metadata.partitionSpecs.length !== 1 || metadata.defaultSpecId !== 0 || partitionSpec?.specId !== 0) throw new Error(`remote push supports only a single partition spec: expectedCount=1, actualCount=${metadata.partitionSpecs.length}, expectedDefaultId=0, actualDefaultId=${metadata.defaultSpecId}, expectedId=0, actualId=${partitionSpec?.specId ?? "missing"}`);
	const ids = /* @__PURE__ */ new Set();
	const partition = partitionSpec.fields.map((field) => {
		if (!isValidPartitionFieldId(field.fieldId) || ids.has(field.fieldId)) throw new Error(`invalid partition field id: field-id=${field.fieldId}`);
		ids.add(field.fieldId);
		if (field.name !== partitionFieldName(field.fieldId)) throw new Error(`unsupported partition field name: field-id=${field.fieldId}, expected=${partitionFieldName(field.fieldId)}, actual=${field.name}`);
		const transform = partitionTransformOf(field.transform);
		if (transform === void 0) throw new Error(`unsupported partition transform for push: transform=${field.transform}`);
		const column = names.get(field.sourceId);
		if (column === void 0 || isTimeTransform(transform) !== (column === "_ake_partition_start")) throw new Error(`unsupported partition source for push: source-id=${field.sourceId}`);
		return column === "_ake_partition_start" ? { transform } : {
			column,
			transform
		};
	});
	return {
		tableUuid: metadata.tableUuid,
		schema,
		partitionSpec,
		partition,
		partitionColumnId: start.id
	};
}
/**
* Iceberg の型名を、Ake のフィールドの型に変換する。
* 根拠: Apache Iceberg Table Spec v3 "Schemas and Data Types"。
* 将来の仕様で型の種類や対応が変更される可能性がある。
*/
function fieldTypeOf(type) {
	const resolved = typeof type === "string" ? ICEBERG_VALUE_TYPES.get(type) : void 0;
	if (resolved === void 0) throw new Error(`unsupported iceberg field type for push: expected=primitive or variant, actual=${typeNameOf(type)}`);
	return resolved;
}
/**
* 列の順、名前、型、必須性、パーティションの定義は一致させ、ID だけを対応付ける。
* 初回に採番が違うテーブルへ送ることと、以降に同名の別の列へ送ることを区別する。
*/
function remoteBindingOf(local, remote, previous) {
	if (previous !== void 0) {
		if (previous.localTableUuid !== local.tableUuid) throw new PushStateResetRequiredError(`local table uuid changed since the first push: expected=${previous.localTableUuid}, actual=${local.tableUuid}`);
		if (previous.remoteTableUuid !== remote.tableUuid) throw new PushStateResetRequiredError(`remote table uuid changed since the first push: expected=${previous.remoteTableUuid}, actual=${remote.tableUuid}`);
		if (previous.fields.length > local.schema.fields.length) throw new PushStateResetRequiredError(`a previously bound field id is missing: expectedMinimum=${previous.fields.length}, actual=${local.schema.fields.length}`);
		if (previous.partitionFields.length !== local.partitionSpec.fields.length) throw new PushStateResetRequiredError(`partition field id count changed since the first push: expected=${previous.partitionFields.length}, actual=${local.partitionSpec.fields.length}`);
	}
	if (local.schema.fields.length !== remote.schema.fields.length) throw new Error(`remote table schema differs from the local table: field count mismatch: expected=${local.schema.fields.length}, actual=${remote.schema.fields.length}`);
	const fieldIdMapping = /* @__PURE__ */ new Map();
	const fields = [];
	const columnIds = [];
	const previousUserFields = previous?.fields.slice(0, -1);
	for (const [index, field] of local.schema.fields.entries()) {
		const target = remote.schema.fields[index];
		if (target === void 0 || field.name !== target.name || field.required !== target.required || typeNameOf(field.type) !== typeNameOf(target.type)) throw new Error(`remote table schema differs from the local table: index=${index}, expectedField=${field.name}, actualField=${target?.name}, expectedType=${typeNameOf(field.type)}, actualType=${typeNameOf(target?.type)}, expectedRequired=${field.required}, actualRequired=${target?.required}`);
		if (typeof field.type !== "string" || typeof target.type !== "string") throw new TypeError(`unsupported iceberg field type for push: expected=primitive or variant, actual=${typeNameOf(field.type)}`);
		const saved = field.name === "_ake_partition_start" ? previous?.fields.at(-1) : previousUserFields?.[index];
		if (saved !== void 0 && (saved.name !== field.name || saved.localId !== field.id || saved.remoteId !== target.id)) throw new PushStateResetRequiredError(`push field id mapping changed: index=${index}, expectedField=${saved.name}, actualField=${field.name}, expectedLocalId=${saved.localId}, expectedRemoteId=${saved.remoteId}, actualLocalId=${field.id}, actualRemoteId=${target.id}`);
		columnIds.push({
			name: field.name,
			localId: field.id,
			remoteId: target.id
		});
		fieldIdMapping.set(field.id, target.id);
		if (target.id !== remote.partitionColumnId) fields.push({
			id: target.id,
			name: target.name,
			type: fieldTypeOf(target.type),
			nullable: !target.required
		});
	}
	if (local.partitionSpec.fields.length !== remote.partitionSpec.fields.length) throw new Error(`remote table partition spec differs from the local table: field count mismatch: expected=${local.partitionSpec.fields.length}, actual=${remote.partitionSpec.fields.length}`);
	const partitionFieldIds = [];
	const partitionFields = [];
	for (const [index, field] of local.partitionSpec.fields.entries()) {
		const target = remote.partitionSpec.fields[index];
		const sourceId = fieldIdMapping.get(field.sourceId);
		if (target === void 0 || sourceId !== target.sourceId || field.transform !== target.transform) throw new Error(`remote table partition spec differs from the local table: index=${index}, expectedSourceId=${sourceId}, actualSourceId=${target?.sourceId}, expectedTransform=${field.transform}, actualTransform=${target?.transform}`);
		const saved = previous?.partitionFields[index];
		if (saved !== void 0 && (saved.localId !== field.fieldId || saved.remoteId !== target.fieldId || saved.sourceId !== field.sourceId || saved.transform !== field.transform)) throw new PushStateResetRequiredError(`push partition field id mapping changed: index=${index}, expectedLocalId=${saved.localId}, expectedRemoteId=${saved.remoteId}, actualLocalId=${field.fieldId}, actualRemoteId=${target.fieldId}, expectedSourceId=${saved.sourceId}, actualSourceId=${field.sourceId}, expectedTransform=${saved.transform}, actualTransform=${field.transform}`);
		partitionFields.push({
			localId: field.fieldId,
			remoteId: target.fieldId,
			sourceId: field.sourceId,
			transform: field.transform
		});
		partitionFieldIds.push(target.fieldId);
	}
	return {
		identity: {
			localTableUuid: local.tableUuid,
			remoteTableUuid: remote.tableUuid,
			fields: columnIds,
			partitionFields
		},
		fields,
		partitionColumnId: remote.partitionColumnId,
		partitionFieldIds,
		fieldIdMapping
	};
}
/** 送信前に、生成したテーブルの定義がカタログと ID まで一致することを確かめる */
function assertSameTableShape(remote, generated) {
	if (remote.schema.schemaId !== generated.schema.schemaId) throw new Error(`generated table schema id differs: expected=${remote.schema.schemaId}, actual=${generated.schema.schemaId}`);
	const { identity } = remoteBindingOf(generated, remote);
	for (const field of identity.fields) if (field.localId !== field.remoteId) throw new Error(`generated table field ids differ: field=${field.name}, expected=${field.remoteId}, actual=${field.localId}`);
	for (const [index, field] of identity.partitionFields.entries()) if (field.localId !== field.remoteId) throw new Error(`generated table partition field ids differ: index=${index}, expected=${field.remoteId}, actual=${field.localId}`);
}
/** 列 ID がすべて同じ場合も予約列の有無を確認し、変換不要なら元のファイルを返す */
async function fileWithRemoteIds(file, fromIds, toIds) {
	if (!Number.isSafeInteger(file.size)) throw new RangeError(`parquet file size exceeds the safe integer range: size=${file.size}`);
	const { tail, size } = await readParquetTail(file);
	const plan = await planParquetForPush(tail.subarray(0, -8), BigInt(size - tail.byteLength), fromIds, toIds);
	if (plan === void 0) return file;
	const parts = [];
	for (let index = 0; index < plan.ranges.length; index += 2) {
		const start = plan.ranges[index];
		const end = plan.ranges[index + 1];
		if (start === void 0 || end === void 0) throw new Error(`incomplete parquet page range: index=${index}`);
		parts.push(file.slice(Number(start), Number(end)));
	}
	const trailer = tail.slice(-8);
	new DataView(trailer.buffer).setUint32(0, plan.metadata.byteLength, true);
	parts.push(new Uint8Array(plan.metadata), trailer);
	return new File(parts, file.name);
}
/**
* 送信する Parquet の列 ID を変換し、ローカルで実体化した行リネージは取り除く。
* 変換後の File と長さを同じスナップショットで渡し、manifest とアップロードで参照する
* ファイルを一致させる。
*/
async function snapshotWithRemoteIds(snapshot, mapping) {
	const files = /* @__PURE__ */ new Map();
	let changed = false;
	const fromIds = [...mapping.keys()];
	const toIds = [...mapping.values()];
	for (const segment of snapshot.segments) {
		const file = await snapshot.getFile(segment);
		const translated = await fileWithRemoteIds(file, fromIds, toIds);
		if (translated === file) files.set(segment, file);
		else {
			files.set({
				...segment,
				bytes: BigInt(translated.size)
			}, translated);
			changed = true;
		}
	}
	if (!changed) return snapshot;
	return {
		segments: [...files.keys()],
		getFile: (segment) => {
			const file = files.get(segment);
			if (file === void 0) return Promise.reject(/* @__PURE__ */ new Error(`no translated data file for segment: path=${segment.path}`));
			return Promise.resolve(file);
		},
		close: snapshot.close
	};
}
// src/remote/manifest_list.ts
/** オブジェクトかどうかを返す */
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
* Avro の文字列を UTF-8 として読むデコーダ
*
* Avro の string は任意の文字列を運ぶ。既定の `ignoreBOM: false` は先頭の U+FEFF を
* 除去して値を壊すため、`ignoreBOM: true` で U+FEFF を値の一部として保持する。
*/
const AVRO_STRING_DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
/**
* 文字列パーティションの境界を UTF-8 として読むデコーダ
*
* 境界の文字列でも先頭の U+FEFF を値の一部として保持する。UTF-8 として読めない
* 境界は、値として扱えないため拒否する。
*/
const PARTITION_STRING_DECODER = new TextDecoder("utf-8", {
	fatal: true,
	ignoreBOM: true
});
/** 配列かどうかを返す */
function isArray(value) {
	return Array.isArray(value);
}
/** JSON の値を Avro スキーマにする */
function parseAvroSchema(value) {
	if (typeof value === "string") return value;
	if (isArray(value)) return value.map((item) => parseAvroSchema(item));
	if (!isRecord(value)) throw new Error("invalid avro schema: expected an object");
	const { type, name } = value;
	if (isArray(type)) return parseAvroSchema(type);
	if (typeof type !== "string") throw new TypeError(`invalid avro schema: type=${JSON.stringify(type)}`);
	const optionalName = typeof name === "string" ? name : void 0;
	switch (type) {
		case "record": {
			const { fields } = value;
			if (!isArray(fields)) throw new Error("invalid avro record schema: fields must be an array");
			return {
				kind: "record",
				name: optionalName,
				fields: fields.map((field) => {
					if (!isRecord(field)) throw new Error("invalid avro record field schema");
					const { name: fieldName, type: fieldType } = field;
					if (typeof fieldName !== "string") throw new TypeError("invalid avro record field name");
					return {
						name: fieldName,
						type: parseAvroSchema(fieldType)
					};
				})
			};
		}
		case "array": {
			const { items } = value;
			return {
				kind: "array",
				items: parseAvroSchema(items)
			};
		}
		case "map": {
			const { values } = value;
			return {
				kind: "map",
				values: parseAvroSchema(values)
			};
		}
		case "enum": {
			const { symbols } = value;
			if (!isArray(symbols) || symbols.some((symbol) => typeof symbol !== "string")) throw new Error("invalid avro enum schema: symbols must be strings");
			return {
				kind: "enum",
				name: optionalName,
				symbols: symbols.filter((symbol) => typeof symbol === "string")
			};
		}
		case "fixed": {
			const { size } = value;
			if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) throw new Error("invalid avro fixed schema: size must be a non-negative integer");
			return {
				kind: "fixed",
				name: optionalName,
				size
			};
		}
		default: return {
			kind: "primitive",
			name: type
		};
	}
}
/** 名前付きの Avro 型を、スキーマから集める */
function registerNamedSchemas(schema, registry) {
	if (typeof schema === "string") return;
	if (isArray(schema)) {
		for (const branch of schema) registerNamedSchemas(branch, registry);
		return;
	}
	if ((schema.kind === "record" || schema.kind === "enum" || schema.kind === "fixed") && schema.name !== void 0) registry.set(schema.name, schema);
	switch (schema.kind) {
		case "record":
			for (const field of schema.fields) registerNamedSchemas(field.type, registry);
			break;
		case "array":
			registerNamedSchemas(schema.items, registry);
			break;
		case "map": registerNamedSchemas(schema.values, registry);
	}
}
/** Avro のバイナリ表現を読むカーソル */
var AvroCursor = class {
	#bytes;
	#offset = 0;
	#view;
	constructor(bytes) {
		this.#bytes = bytes;
		this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}
	/** 残りのバイト数 */
	get remaining() {
		return this.#bytes.byteLength - this.#offset;
	}
	/** 指定した長さのバイト列を読む */
	bytes(length) {
		if (!Number.isSafeInteger(length) || length < 0 || length > this.remaining) throw new Error(`invalid avro bytes length: length=${String(length)}`);
		const value = this.#bytes.subarray(this.#offset, this.#offset + length);
		this.#offset += length;
		return value;
	}
	/** 符号付きの long を読む */
	long() {
		let result = 0n;
		let shift = 0n;
		while (true) {
			if (this.#offset >= this.#bytes.byteLength) throw new Error("unexpected end of avro input");
			const byte = this.#bytes[this.#offset] ?? 0;
			this.#offset += 1;
			result |= BigInt(byte & 127) << shift;
			if ((byte & 128) === 0) break;
			shift += 7n;
			if (shift > 63n) throw new Error("avro long is too large");
		}
		return result >> 1n ^ -(result & 1n);
	}
	/** 符号付きの int を読む */
	int() {
		const value = Number(this.long());
		if (!Number.isSafeInteger(value)) throw new TypeError("avro int is out of range");
		return value;
	}
	/** 長さ付きのバイト列を読む */
	sized() {
		const length = this.long();
		if (length < 0n || length > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`invalid avro length: length=${String(length)}`);
		return this.bytes(Number(length));
	}
	/** 文字列を読む */
	string() {
		return AVRO_STRING_DECODER.decode(this.sized());
	}
	/** 32 bit の浮動小数点数を読む */
	float() {
		if (this.remaining < 4) throw new Error("unexpected end of avro float");
		const value = this.#view.getFloat32(this.#offset, true);
		this.#offset += 4;
		return value;
	}
	/** 64 bit の浮動小数点数を読む */
	double() {
		if (this.remaining < 8) throw new Error("unexpected end of avro double");
		const value = this.#view.getFloat64(this.#offset, true);
		this.#offset += 8;
		return value;
	}
};
/** Avro の値を読む */
function decodeAvroValue(cursor, schema, named) {
	if (typeof schema === "string") switch (schema) {
		case "null": return null;
		case "boolean": return cursor.long() !== 0n;
		case "int": return cursor.int();
		case "long": return cursor.long();
		case "float": return cursor.float();
		case "double": return cursor.double();
		case "bytes": return cursor.sized();
		case "string": return cursor.string();
		default: {
			const referenced = named.get(schema);
			if (referenced === void 0) throw new Error(`unknown avro type: type=${schema}`);
			return decodeAvroValue(cursor, referenced, named);
		}
	}
	if (isArray(schema)) {
		const index = cursor.long();
		if (index < 0n || index >= BigInt(schema.length)) throw new Error(`invalid avro union index: index=${String(index)}`);
		const branch = schema[Number(index)];
		if (branch === void 0) throw new Error(`invalid avro union index: index=${String(index)}`);
		return decodeAvroValue(cursor, branch, named);
	}
	switch (schema.kind) {
		case "record": {
			const record = {};
			for (const field of schema.fields) record[field.name] = decodeAvroValue(cursor, field.type, named);
			return record;
		}
		case "array": {
			const values = [];
			decodeArray(cursor, () => {
				values.push(decodeAvroValue(cursor, schema.items, named));
			});
			return values;
		}
		case "map": {
			const values = {};
			decodeArray(cursor, () => {
				const key = cursor.string();
				values[key] = decodeAvroValue(cursor, schema.values, named);
			});
			return values;
		}
		case "enum": {
			const index = cursor.int();
			const symbol = schema.symbols[index];
			if (symbol === void 0) throw new Error(`invalid avro enum index: index=${index}`);
			return symbol;
		}
		case "fixed": return cursor.bytes(schema.size);
		case "primitive": return decodeAvroValue(cursor, schema.name, named);
	}
}
/** Avro の配列または map のブロックを読む */
function decodeArray(cursor, readItem) {
	while (true) {
		let count = cursor.long();
		if (count === 0n) return;
		if (count < 0n) {
			count = -count;
			cursor.long();
		}
		for (let index = 0n; index < count; index += 1n) readItem(Number(index));
	}
}
/** ヘッダーの map を読む */
function readMetadata(cursor) {
	const metadata = /* @__PURE__ */ new Map();
	while (true) {
		let count = cursor.long();
		if (count === 0n) return metadata;
		if (count < 0n) {
			count = -count;
			cursor.long();
		}
		for (let index = 0n; index < count; index += 1n) {
			const key = cursor.string();
			metadata.set(key, cursor.sized());
		}
	}
}
/** OCF のヘッダーを読む */
function readContainerHeader(cursor) {
	const magic = cursor.bytes(4);
	if (magic[0] !== 79 || magic[1] !== 98 || magic[2] !== 106 || magic[3] !== 1) throw new Error("invalid avro object container file magic");
	const metadata = readMetadata(cursor);
	const schemaBytes = metadata.get("avro.schema");
	if (schemaBytes === void 0) throw new Error("avro object container file has no avro.schema");
	const codecBytes = metadata.get("avro.codec");
	const codec = codecBytes === void 0 ? "null" : new TextDecoder().decode(codecBytes);
	if (codec !== "null" && codec !== "deflate") throw new Error(`unsupported avro codec for manifest list: codec=${codec}`);
	return {
		schema: parseAvroSchema(JSON.parse(new TextDecoder().decode(schemaBytes))),
		sync: cursor.bytes(16),
		codec
	};
}
/** 圧縮された Avro のブロックを展開する */
async function decodeBlock(block, codec) {
	if (codec === "null") return block;
	if (codec !== "deflate") throw new Error(`unsupported avro codec for manifest list: codec=${codec}`);
	const copy = new Uint8Array(block.byteLength);
	copy.set(block);
	const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}
/** OCF のブロックを読む */
async function readContainerRecords(cursor, schema, sync, codec) {
	const named = /* @__PURE__ */ new Map();
	registerNamedSchemas(schema, named);
	const records = [];
	while (cursor.remaining > 0) {
		const count = cursor.long();
		if (count < 0n) throw new Error(`invalid avro block record count: count=${String(count)}`);
		const size = cursor.long();
		if (size < 0n) throw new Error(`invalid avro block size: size=${String(size)}`);
		const block = cursor.bytes(Number(size));
		const blockSync = cursor.bytes(16);
		if (blockSync.length !== sync.length || blockSync.some((byte, index) => byte !== sync[index])) throw new Error("avro block sync marker mismatch");
		const blockCursor = new AvroCursor(await decodeBlock(block, codec));
		for (let index = 0n; index < count; index += 1n) records.push(decodeAvroValue(blockCursor, schema, named));
		if (blockCursor.remaining !== 0) throw new Error(`avro block has trailing bytes: bytes=${blockCursor.remaining}`);
	}
	return records;
}
/** 旧版と標準のどちらの名前でも、整数のフィールドを読む */
function intFieldAny(record, names) {
	for (const name of names) if (record[name] !== void 0) return intField(record, name);
	throw new Error(`manifest list has no integer: field=${names.join("|")}`);
}
/** 記録から文字列を取り出す */
function stringField(record, name) {
	const value = record[name];
	if (typeof value !== "string") throw new TypeError(`manifest list has no string: field=${name}`);
	return value;
}
/** 記録から整数を取り出す */
function intField(record, name) {
	const value = record[name];
	if (typeof value === "number" && Number.isSafeInteger(value)) return value;
	if (typeof value === "bigint" && value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value);
	throw new Error(`manifest list has no integer: field=${name}`);
}
/** 記録から long を取り出す */
function longField(record, name) {
	const value = record[name];
	if (typeof value === "bigint") return value;
	if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
	throw new Error(`manifest list has no long: field=${name}`);
}
/** manifest list の非負の整数を確かめる */
function nonNegativeInt(value, field) {
	if (value < 0) throw new Error(`invalid manifest list ${field}: expected>=0, actual=${value}`);
	return value;
}
/** manifest list の非負の long を確かめる */
function nonNegativeLong(value, field) {
	if (value < 0n) throw new Error(`invalid manifest list ${field}: expected>=0, actual=${value}`);
	return value;
}
/** manifest list の正の long を確かめる */
function positiveLong(value, field) {
	if (value <= 0n) throw new Error(`invalid manifest list ${field}: expected>0, actual=${value}`);
	return value;
}
/** Avro の値を、エラーメッセージに書ける文字列にする */
function avroValueText(value) {
	return typeof value === "bigint" ? value.toString() : JSON.stringify(value) ?? "undefined";
}
/** リトルエンディアンのバイト列から、partition の境界を読む */
function partitionBoundOf(kind, bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	switch (kind) {
		case "int":
			if (bytes.byteLength !== 4) throw new Error(`invalid int partition bound: bytes=${bytes.byteLength}`);
			return view.getInt32(0, true).toString();
		case "long":
			if (bytes.byteLength !== 8) throw new Error(`invalid long partition bound: bytes=${bytes.byteLength}`);
			return view.getBigInt64(0, true).toString();
		case "string": return PARTITION_STRING_DECODER.decode(bytes);
		case "void": throw new Error("void partition field must not have bounds");
	}
}
/** manifest list の partitions フィールドを、引き継ぎ用の要約に変換する */
function partitionSummariesOf(value, kinds) {
	if (value === void 0 || value === null || kinds === void 0) return [];
	if (!Array.isArray(value)) throw new TypeError("manifest list partitions is not an array");
	if (value.length !== kinds.length) throw new Error(`manifest list partition summary count does not match partition spec: expected=${kinds.length}, actual=${value.length}`);
	return value.map((item, index) => {
		if (!isRecord(item)) throw new Error(`manifest list partition summary is not an object: index=${index}`);
		const containsNull = item["contains_null"];
		if (typeof containsNull !== "boolean") throw new TypeError(`manifest list partition summary has no contains_null: index=${index}`);
		const kind = kinds[index];
		if (kind === void 0) throw new Error(`manifest list partition summary kind is missing: index=${index}`);
		const lower = item["lower_bound"];
		const upper = item["upper_bound"];
		const lowerPresent = lower !== void 0 && lower !== null;
		const upperPresent = upper !== void 0 && upper !== null;
		if (kind === "void") {
			if (lowerPresent || upperPresent) throw new Error(`void partition field must not have bounds: index=${index}`);
			return { containsNull };
		}
		if (lowerPresent && !(lower instanceof Uint8Array) || upperPresent && !(upper instanceof Uint8Array)) throw new TypeError(`manifest list partition summary bound is not bytes: index=${index}`);
		if (!lowerPresent || !upperPresent) return { containsNull };
		return {
			containsNull,
			kind,
			minimum: partitionBoundOf(kind, lower),
			maximum: partitionBoundOf(kind, upper)
		};
	});
}
/** manifest list のバイト列を読み、引き継ぎ用のエントリーを返す */
async function readManifestList(bytes, options = {}) {
	const cursor = new AvroCursor(bytes);
	const { schema, sync, codec } = readContainerHeader(cursor);
	const records = await readContainerRecords(cursor, schema, sync, codec);
	const entries = [];
	for (const record of records) {
		if (!isRecord(record)) throw new Error("manifest list record is not an object");
		if (record["key_metadata"] !== void 0 && record["key_metadata"] !== null) throw new Error("encrypted manifest lists are not supported");
		const content = intField(record, "content");
		if (content !== 0 && content !== 1) throw new Error(`invalid manifest list content: expected=0 or 1, actual=${content}`);
		const partitionSpecId = nonNegativeInt(intField(record, "partition_spec_id"), "partition_spec_id");
		const manifestPath = stringField(record, "manifest_path");
		if (manifestPath === "") throw new Error(`invalid manifest list manifest_path: expected non-empty string, actual=${JSON.stringify(manifestPath)}`);
		const manifestLength = nonNegativeLong(longField(record, "manifest_length"), "manifest_length");
		const sequenceNumber = positiveLong(longField(record, "sequence_number"), "sequence_number");
		const addedSnapshotId = positiveLong(longField(record, "added_snapshot_id"), "added_snapshot_id");
		const addedDataFiles = nonNegativeInt(intFieldAny(record, ["added_files_count", "added_data_files_count"]), "added_data_files");
		const existingDataFiles = nonNegativeInt(intFieldAny(record, ["existing_files_count", "existing_data_files_count"]), "existing_data_files");
		const deletedDataFiles = nonNegativeInt(intFieldAny(record, ["deleted_files_count", "deleted_data_files_count"]), "deleted_data_files");
		const addedRows = nonNegativeLong(longField(record, "added_rows_count"), "added_rows_count");
		const existingRows = nonNegativeLong(longField(record, "existing_rows_count"), "existing_rows_count");
		const deletedRows = nonNegativeLong(longField(record, "deleted_rows_count"), "deleted_rows_count");
		const minSequenceNumber = nonNegativeLong(longField(record, "min_sequence_number"), "min_sequence_number");
		if (minSequenceNumber > sequenceNumber) throw new Error(`invalid manifest list min_sequence_number: expected<=${sequenceNumber}, actual=${minSequenceNumber}`);
		const firstRowIdValue = record["first_row_id"];
		let firstRowId;
		if (firstRowIdValue !== null && firstRowIdValue !== void 0) {
			if (content === 1) throw new Error(`invalid manifest list first_row_id: delete manifest must be null, content=${content}, actual=${avroValueText(firstRowIdValue)}`);
			firstRowId = nonNegativeLong(longField(record, "first_row_id"), "first_row_id");
		}
		entries.push({
			content,
			partitionSpecId,
			manifestPath,
			manifestLength: manifestLength.toString(),
			sequenceNumber: sequenceNumber.toString(),
			addedSnapshotId: addedSnapshotId.toString(),
			addedDataFiles,
			existingDataFiles,
			deletedDataFiles,
			addedRows: addedRows.toString(),
			existingRows: existingRows.toString(),
			deletedRows: deletedRows.toString(),
			minSequenceNumber: minSequenceNumber.toString(),
			...firstRowId === void 0 ? {} : { firstRowId: firstRowId.toString() },
			partitionSummaries: partitionSummariesOf(record["partitions"], options.partitionKinds)
		});
	}
	return entries;
}
// src/remote/push.ts
/** push の状態を保存する IndexedDB のストア */
const defaultPushStateStore = new IndexedDbPushStateStore();
/** partition spec の各フィールドについて、引き継ぐ manifest list の要約の値の型を返す */
function partitionSummaryKindsOf(shape) {
	return shape.partition.map((definition) => {
		if (definition.transform === "void") return "void";
		if (definition.column === void 0 || definition.transform !== "identity") return "int";
		const field = shape.schema.fields.find((candidate) => candidate.name === definition.column);
		if (field === void 0) throw new Error(`partition source column is missing: column=${definition.column}`);
		if (field.type === "int") return "int";
		if (field.type === "long") return "long";
		if (field.type === "string") return "string";
		const type = typeof field.type === "string" ? field.type : "structured";
		throw new Error(`unsupported partition source type for push: column=${definition.column}, type=${type}`);
	});
}
/** 追記元または生成した metadata から現在のスナップショットを選ぶ */
function currentSnapshotOf(metadata) {
	const snapshot = metadata.snapshots.find((entry) => entry.snapshotId === metadata.currentSnapshotId);
	if (snapshot === void 0) throw new Error(`iceberg current snapshot is missing: table=${metadata.tableUuid}, expected=${String(metadata.currentSnapshotId)}, actual=absent`);
	return snapshot;
}
/** ローカルのテーブルのストアのディレクトリを返す */
function localDirectoryOf(record) {
	const prefix = "opfs://";
	const suffix = `/tables/${record.table}`;
	if (!record.tablePath.startsWith(prefix) || !record.tablePath.endsWith(suffix)) throw new Error(`local table path is not an OPFS table: path=${record.tablePath}`);
	const directory = record.tablePath.slice(7, record.tablePath.length - suffix.length);
	if (directory === "") throw new Error(`local table path has no directory: path=${record.tablePath}`);
	return directory;
}
/** リモートへ作るテーブルのプロパティを、ローカルの metadata から取り出す */
function propertiesOf(metadata) {
	return Object.fromEntries(Object.entries(metadata.properties).filter(([key]) => key !== "schema.name-mapping.default"));
}
/** カタログへの接続前に、テーブル作成と増分管理に使うルートをそろえる */
function normalizePushStorePath(storePath, method = "Store.push") {
	if (storePath === void 0) return;
	if (typeof storePath !== "string") throw new TypeError(`${method}.storePath must be a string: actual=${typeof storePath}`);
	const normalized = storePath.replace(/\/+$/u, "");
	if (normalized === "") throw new TypeError(`${method}.storePath after trimming slashes: expected=non-empty path, actual=empty`);
	return normalized;
}
/** push 状態のキーに使う S3 の接続先を、末尾のスラッシュを除いた URL にそろえる */
function normalizePushStorageEndpoint(endpoint) {
	const url = new URL(endpoint);
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError(`unsupported S3 endpoint protocol: protocol=${url.protocol}`);
	if (url.search !== "" || url.hash !== "") throw new TypeError("S3 endpoint must not have a query or fragment");
	const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/u, "");
	return `${url.origin}${path}`;
}
/** リモートのテーブルを読み込む。初回だけ、無ければ namespace とテーブルを作る */
async function loadOrCreateTable(options, localMetadata, shape, state) {
	const { catalog, namespace, table, storePath } = options.target;
	try {
		return {
			result: await catalog.loadTable(namespace, table),
			created: false
		};
	} catch (error) {
		if (!(error instanceof IcebergRestCatalogError) || error.status !== 404) throw error;
		if (state !== void 0) throw new PushStateResetRequiredError(`previously bound remote table is missing: table=${options.target.table}, expected=${state.binding.remoteTableUuid}, actual=not found`, { cause: error });
	}
	if (!await catalog.namespaceExists(namespace)) await catalog.createNamespace(namespace, { owner: "ake" });
	return {
		result: await catalog.createTable(namespace, {
			name: table,
			...storePath === void 0 ? {} : { location: `${storePath}/tables/${table}` },
			schema: shape.schema,
			partitionSpec: shape.partitionSpec,
			properties: propertiesOf(localMetadata)
		}),
		created: true
	};
}
/** リモートの場所へデータファイルと manifest をアップロードする */
async function uploadTable(table, storage) {
	for (const dataFile of table.dataFiles) {
		const bytes = new Uint8Array(await dataFile.file.arrayBuffer());
		await storage.put(dataFile.path, bytes);
	}
	for (const manifest of table.manifests) await storage.put(manifest.path, manifest.bytes);
	for (const manifest of table.deleteManifests) await storage.put(manifest.path, manifest.bytes);
	await storage.put(table.manifestListPath, table.manifestListBytes);
}
/**
* 差分ファイルだけを渡したビルダーの総計に、引き継いだファイルを加える。
*
* Iceberg Table Spec「Manifest Lists」節の added と existing は互いに重複せず、
* deleted は既に除かれている。親の summary に集計がなくても行数とファイル数を
* 復元できる。データファイルのバイト数は manifest の長さからは分からない。
*/
function appendSnapshot(added, parent, manifests) {
	const summary = { ...added.summary };
	const addedRecords = summary["added-records"];
	const addedFiles = summary["added-data-files"];
	const addedBytes = summary["added-files-size"];
	if (addedRecords === void 0 || addedFiles === void 0 || addedBytes === void 0) throw new Error(`incomplete append summary: expected=added-records,added-data-files,added-files-size, actual=${Object.keys(summary).join(",")}`);
	let records = BigInt(addedRecords);
	let files = BigInt(addedFiles);
	for (const manifest of manifests) {
		records += BigInt(manifest.addedRows) + BigInt(manifest.existingRows);
		files += BigInt(manifest.addedDataFiles) + BigInt(manifest.existingDataFiles);
	}
	const previousBytes = parent.summary["total-files-size"];
	if (previousBytes !== void 0 && /^\d+$/u.test(previousBytes)) summary["total-files-size"] = (BigInt(previousBytes) + BigInt(addedBytes)).toString();
	else delete summary["total-files-size"];
	return {
		...added,
		parentSnapshotId: parent.snapshotId,
		summary: {
			...summary,
			"total-records": records.toString(),
			"total-data-files": files.toString()
		}
	};
}
/**
* リモートの現在のスナップショットが参照する manifest を取得する
*
* リモートにデータが無い場合は空の配列を返す。削除 manifest を引き継ぐと
* 削除ベクターまで正しく扱う必要があるため、現時点では明示的に拒否する。
*/
async function remoteManifestEntriesOf(options, current, partitionKinds) {
	if (current === void 0) return [];
	if (!current.manifestList.startsWith("s3://")) throw new Error(`remote manifest list must be an s3 URI: table=${options.target.table}, path=${current.manifestList}`);
	const manifestListBytes = await options.target.storage.get(current.manifestList);
	if (manifestListBytes === void 0) throw new Error(`remote manifest list is missing: table=${options.target.table}, path=${current.manifestList}`);
	const entries = await readManifestList(manifestListBytes, { partitionKinds });
	if (entries.some((entry) => entry.content !== 0)) throw new Error(`remote table has deletion manifests, which push does not support: table=${options.target.table}`);
	return entries;
}
/** ローカルの現在のスナップショットに含まれるデータファイルの相対パスを返す */
function localFilesOf(record) {
	return record.dataFiles.map((file) => file.relativePath).toSorted();
}
/** 指定したデータファイルだけを含むスナップショットを作る */
function snapshotOfFiles(options, filePaths) {
	const wanted = new Set(filePaths);
	const segments = options.snapshot.segments.filter((segment) => segment.table === options.table && wanted.has(segment.path));
	if (segments.length !== filePaths.length) throw new Error(`local snapshot is missing data files: table=${options.table}, expected=${filePaths.length}, actual=${segments.length}`);
	return {
		segments,
		getFile: (segment) => options.snapshot.getFile(segment),
		close: () => Promise.resolve()
	};
}
/** push 先を識別する状態のキーを返す */
function pushStateIdOf(directory, target, stateScope) {
	return JSON.stringify([
		directory,
		stateScope,
		target.storePath,
		target.namespace,
		target.table
	]);
}
/** 状態スコープの文字列を、カタログ URI、warehouse、S3 エンドポイント、リージョンに分ける */
function scopePartsOf(scope) {
	let parsed;
	try {
		parsed = JSON.parse(scope);
	} catch {
		return;
	}
	if (!Array.isArray(parsed) || parsed.length !== 4) return;
	const catalogUri = Reflect.get(parsed, 0);
	const warehouse = Reflect.get(parsed, 1);
	const endpoint = Reflect.get(parsed, 2);
	const region = Reflect.get(parsed, 3);
	if (typeof catalogUri !== "string" || typeof warehouse !== "string" || typeof endpoint !== "string" || typeof region !== "string") return;
	return [
		catalogUri,
		warehouse,
		endpoint,
		region
	];
}
/** 状態スコープの接続先を、現在のキーの表記に正規化する */
function normalizedStateScopeOf(scope) {
	const parts = scopePartsOf(scope);
	if (parts === void 0) return;
	try {
		return JSON.stringify([
			icebergRestCatalogBaseUri(parts[0]),
			parts[1],
			normalizePushStorageEndpoint(parts[2]),
			parts[3]
		]);
	} catch {
		return;
	}
}
/** 2 つの状態スコープが、接続先の URL 表記を除いて同じ宛先を指すかどうかを返す */
function stateScopesMatch(left, right) {
	const normalizedLeft = normalizedStateScopeOf(left);
	return normalizedLeft !== void 0 && normalizedLeft === normalizedStateScopeOf(right);
}
/** 状態キーの配列を分解する */
function parseStateKey(key) {
	let parsed;
	try {
		parsed = JSON.parse(key);
	} catch {
		return;
	}
	if (!Array.isArray(parsed) || parsed.length !== 5) return;
	const directory = Reflect.get(parsed, 0);
	const scope = Reflect.get(parsed, 1);
	const storePathValue = Reflect.get(parsed, 2);
	const namespace = Reflect.get(parsed, 3);
	const table = Reflect.get(parsed, 4);
	if (typeof directory !== "string" || typeof scope !== "string" || !Array.isArray(namespace) || typeof table !== "string") return;
	const namespaceParts = [];
	for (let index = 0; index < namespace.length; index += 1) {
		const part = Reflect.get(namespace, index);
		if (typeof part !== "string") return;
		namespaceParts.push(part);
	}
	return {
		directory,
		scope,
		...typeof storePathValue === "string" ? { storePath: storePathValue } : {},
		namespace: namespaceParts,
		table
	};
}
/**
* 状態キーが、指定した宛先の同じ接続先を指すかどうかを返す
*
* 接続先の URL は、既定ポート、ホスト名の大文字小文字、相対パスを正規化してから比べる。
*/
function pushStateKeyMatches(key, directory, target, stateScope) {
	const parts = parseStateKey(key);
	if (parts === void 0 || parts.directory !== directory || parts.table !== target.table || parts.storePath !== target.storePath || parts.namespace.length !== target.namespace.length || parts.namespace.some((part, index) => part !== target.namespace[index])) return false;
	return stateScopesMatch(parts.scope, stateScope);
}
/** 現在のキー以外で、同じ宛先の旧い表記を持つ状態キーを返す */
async function legacyStateIdsOf(directory, target, stateScope, stateId) {
	return (await defaultPushStateStore.listKeys()).filter((key) => key !== stateId && pushStateKeyMatches(key, directory, target, stateScope)).toSorted();
}
/**
* 宛先の push 状態を削除する
*
* 次の push は初回として扱われ、すべてのファイルを送る。ローカルのデータには触れず、
* リモートにも通信しない。保存先の状態キーごとに push と同じ Web Lock を取るため、
* 同じ宛先の実行中の push とは直列になる。接続先の正規化前のキーが残っている場合も、
* その旧キーのロックも取る。
*/
async function clearPushState(directory, target, stateScope) {
	const currentStateId = pushStateIdOf(directory, target, stateScope);
	const sortedStateIds = [.../* @__PURE__ */ new Set([currentStateId, ...await legacyStateIdsOf(directory, target, stateScope, currentStateId)])].toSorted();
	const withLocks = async (index, action) => {
		const stateId = sortedStateIds[index];
		if (stateId === void 0) {
			await action();
			return;
		}
		await navigator.locks.request(`ake:remote-push:${stateId}`, () => withLocks(index + 1, action));
	};
	await withLocks(0, async () => {
		for (const id of sortedStateIds) await defaultPushStateStore.delete(id);
	});
}
/** 保存している完了状態から、公開する push の結果だけを取り出す */
function pushResultOf(completed) {
	return {
		created: completed.created,
		localSnapshotId: completed.localSnapshotId,
		tableUuid: completed.tableUuid,
		location: completed.location,
		remoteSnapshotId: completed.remoteSnapshotId
	};
}
/** 競合時の再試行設定を既定値で補う */
function normalizeConflictRetry(options) {
	const maxAttempts = options?.maxAttempts ?? 3;
	const initialDelayMs = options?.initialDelayMs ?? 100;
	if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new TypeError(`conflictRetry.maxAttempts must be a positive integer: actual=${String(maxAttempts)}`);
	if (!Number.isSafeInteger(initialDelayMs) || initialDelayMs < 0) throw new TypeError(`conflictRetry.initialDelayMs must be a non-negative integer: actual=${String(initialDelayMs)}`);
	return {
		maxAttempts,
		initialDelayMs
	};
}
/** 指定した時間だけ待つ */
function delay(milliseconds) {
	if (milliseconds === 0) return Promise.resolve();
	const { promise, resolve } = Promise.withResolvers();
	setTimeout(resolve, milliseconds);
	return promise;
}
/** 応答の現在の ID だけでは、送った manifest と同じ追記だと確定できない */
function assertCommitResponse(metadata, pending) {
	if (metadata.currentSnapshotId !== pending.snapshotId) throw new Error(`remote commit returned a different snapshot: expected=${pending.snapshotId}, actual=${String(metadata.currentSnapshotId)}`);
	pendingCommitStatus(metadata, pending);
}
/** カタログが要求そのものを拒否したと確定できるエラーかを返す */
function isDefinitiveCommitRejection(error) {
	if (!(error instanceof IcebergRestCatalogError)) return false;
	if (error.status < 400 || error.status >= 500) return false;
	return error.status !== 408 && error.status !== 409 && error.status !== 425 && error.status !== 429;
}
/**
* リモートの metadata の形状とローカルのテーブルの対応を、公開できるエラー型にそろえて返す
*
* 形状や ID の対応が合わない場合は `SchemaMismatchError` にする。プロトコルの未対応や
* 保存済みの状態の不一致は、それぞれの公開エラー型のまま伝える。
*/
function remoteShapeAndBindingForPush(table, local, metadata, binding) {
	try {
		const remote = tableShapeOf(metadata);
		return {
			remote,
			binding: remoteBindingOf(local, remote, binding)
		};
	} catch (error) {
		if (error instanceof SchemaMismatchError || error instanceof IcebergRestProtocolError || error instanceof PushStateResetRequiredError) throw error;
		throw new SchemaMismatchError(table, error instanceof Error ? error.message : String(error));
	}
}
/**
* 初送と再送で同じ経路を使う
*
* 応答を確認するまでは pending を残す。ただし、カタログが要求自体を拒否したと確定できる
* 場合は、同じ要求を再送しても成功しないため pending だけを外す。
*/
async function commitPendingPush(target, local, stateId, state, pending, alreadyCommitted) {
	if (!alreadyCommitted) {
		let committed;
		try {
			committed = await target.catalog.updateTable(target.namespace, target.table, pending.request, { idempotencyKey: pending.idempotencyKey });
		} catch (error) {
			if (isDefinitiveCommitRejection(error)) await defaultPushStateStore.put(stateId, state);
			throw error;
		}
		remoteShapeAndBindingForPush(target.table, local, committed.metadata, state.binding);
		assertCommitResponse(committed.metadata, pending.request.updates[0].snapshot);
	}
	const completed = {
		created: pending.created,
		files: pending.files,
		localSnapshotId: pending.localSnapshotId,
		tableUuid: pending.tableUuid,
		location: pending.location,
		remoteSnapshotId: pending.remoteSnapshotId
	};
	await defaultPushStateStore.put(stateId, {
		...state,
		last: completed
	});
	return completed;
}
/** 1 回分の push を試す */
async function pushTableAttempt(options, localMetadata, localSnapshotId, record, stateId, attempt) {
	const saved = await defaultPushStateStore.get(stateId);
	const legacyStateIds = await legacyStateIdsOf(localDirectoryOf(record), options.target, options.stateScope ?? "", stateId);
	for (const legacyStateId of legacyStateIds) if (await defaultPushStateStore.get(legacyStateId) !== void 0) throw new PushStateResetRequiredError(`push state uses an old destination key: expected=${stateId}, actual=${legacyStateId}`);
	const local = tableShapeOf(localMetadata);
	const loaded = await loadOrCreateTable(options, localMetadata, local, saved);
	if (loaded.created) attempt.created = true;
	const remoteMetadata = loaded.result.metadata;
	const { remote, binding } = remoteShapeAndBindingForPush(options.table, local, remoteMetadata, saved?.binding);
	const state = {
		writerId: saved?.writerId ?? uuidV7(),
		binding: binding.identity,
		...saved?.last === void 0 ? {} : { last: saved.last }
	};
	if (saved?.binding.fields.length !== binding.identity.fields.length) await defaultPushStateStore.put(stateId, {
		...saved,
		...state
	});
	if (saved?.pending !== void 0) {
		const status = pendingCommitStatus(remoteMetadata, saved.pending.request.updates[0].snapshot);
		if (status !== "conflict") {
			const completed = await commitPendingPush(options.target, local, stateId, state, saved.pending, status === "committed");
			if (completed.localSnapshotId === localSnapshotId) return pushResultOf(completed);
			return pushTableAttempt(options, localMetadata, localSnapshotId, record, stateId, attempt);
		}
		await defaultPushStateStore.put(stateId, state);
	}
	if (state.last !== void 0) {
		if (lastPushStatus(remoteMetadata, state.last.remoteSnapshotId) === "removed") throw new PushStateResetRequiredError(`remote main no longer contains the last pushed snapshot: table=${options.target.table}, expected=${state.last.remoteSnapshotId}, actual=${String(remoteMetadata.currentSnapshotId)}`);
	}
	if (state.last?.localSnapshotId === localSnapshotId) return pushResultOf(state.last);
	const currentFiles = localFilesOf(record);
	let newFiles = currentFiles;
	if (state.last !== void 0) {
		const previousFiles = new Set(state.last.files);
		const currentFileSet = new Set(currentFiles);
		const removedFiles = [...previousFiles].filter((path) => !currentFileSet.has(path));
		if (removedFiles.length > 0) throw new PushStateResetRequiredError(`local table files were replaced since the last push: table=${options.table}, files=${removedFiles.join(",")}`);
		newFiles = currentFiles.filter((path) => !previousFiles.has(path));
		if (newFiles.length === 0) return pushResultOf(state.last);
	}
	if (newFiles.length === 0) throw new Error(`local table has no data files to push: table=${options.table}`);
	const parent = remoteMetadata.currentSnapshotId === null ? void 0 : currentSnapshotOf(remoteMetadata);
	const remoteManifests = await remoteManifestEntriesOf(options, parent, partitionSummaryKindsOf(remote));
	const writerStorePath = `${remoteMetadata.location.replace(/\/+$/u, "")}/writers/${state.writerId}`;
	const nextSequence = remoteMetadata.lastSequenceNumber + 1n;
	if (nextSequence > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`remote table sequence number is too large: table=${options.target.table}`);
	const snapshotToUpload = await snapshotWithRemoteIds(snapshotOfFiles(options, newFiles), binding.fieldIdMapping);
	const table = await buildIcebergFromFields({
		directory: localDirectoryOf(record),
		storePath: writerStorePath,
		schemaId: remoteMetadata.currentSchemaId,
		partitionColumnId: binding.partitionColumnId,
		partitionFieldIds: binding.partitionFieldIds,
		table: options.table,
		snapshot: snapshotToUpload,
		fields: binding.fields,
		partition: remote.partition,
		version: Number(nextSequence),
		nextRowId: remoteMetadata.nextRowId,
		properties: propertiesOf(localMetadata),
		previousManifests: JSON.stringify(remoteManifests),
		tableUuid: remoteMetadata.tableUuid
	});
	const generatedMetadata = parseTableMetadataBytes(table.metadataBytes);
	assertSameTableShape(remote, tableShapeOf(generatedMetadata));
	const added = currentSnapshotOf(generatedMetadata);
	const snapshot = parent === void 0 ? added : appendSnapshot(added, parent, remoteManifests);
	if (snapshot.schemaId !== remoteMetadata.currentSchemaId) throw new Error(`remote snapshot schema differs from the table: expected=${remoteMetadata.currentSchemaId}, actual=${String(snapshot.schemaId)}`);
	await uploadTable(table, options.target.storage);
	const request = {
		requirements: [
			{
				type: "assert-table-uuid",
				uuid: remoteMetadata.tableUuid
			},
			{
				type: "assert-ref-snapshot-id",
				ref: "main",
				snapshotId: remoteMetadata.currentSnapshotId
			},
			{
				type: "assert-current-schema-id",
				currentSchemaId: remoteMetadata.currentSchemaId
			},
			{
				type: "assert-default-spec-id",
				defaultSpecId: remoteMetadata.defaultSpecId
			}
		],
		updates: [{
			action: "add-snapshot",
			snapshot
		}, {
			action: "set-snapshot-ref",
			refName: "main",
			snapshotId: snapshot.snapshotId,
			type: "branch"
		}]
	};
	const pendingPush = {
		created: loaded.created,
		files: currentFiles,
		localSnapshotId,
		remoteSnapshotId: snapshot.snapshotId,
		idempotencyKey: uuidV7(),
		request,
		tableUuid: remoteMetadata.tableUuid,
		location: remoteMetadata.location
	};
	await defaultPushStateStore.put(stateId, {
		...state,
		pending: pendingPush
	});
	return pushResultOf(await commitPendingPush(options.target, local, stateId, state, pendingPush, false));
}
/**
* 1 回分の push を行う
*
* カタログの競合時は、リモートの状態を読み直す。別の commit が先に反映された
* ことを確認できた場合にだけ新しい Idempotency-Key を発行する。要求自体が拒否された
* 場合は保留中の commit を外してエラーを返す。それ以外の失敗では、保留中の commit を
* 残して呼び出し側の再試行に任せる。
*/
async function pushTable(options) {
	const record = options.snapshot.records.get(options.table);
	if (record === void 0) throw new Error(`local table is not in the snapshot: table=${options.table}`);
	if (options.target.table !== options.table) throw new Error(`remote table name must match local table name: local=${options.table}, remote=${options.target.table}`);
	if ((record.deleteFiles ?? []).length > 0) throw new Error(`remote push does not support deletion vectors yet: table=${options.table}`);
	const localMetadata = parseTableMetadataBytes(record.metadataBytes);
	if (localMetadata.currentSnapshotId === null) throw new Error(`local table has no snapshot to push: table=${options.table}`);
	const localSnapshotId = localMetadata.currentSnapshotId;
	const stateId = pushStateIdOf(localDirectoryOf(record), options.target, options.stateScope ?? "");
	const retry = normalizeConflictRetry(options.conflictRetry);
	return await navigator.locks.request(`ake:remote-push:${stateId}`, async () => {
		const attempt = { created: false };
		for (let attemptNumber = 1;; attemptNumber += 1) try {
			const result = await pushTableAttempt(options, localMetadata, localSnapshotId, record, stateId, attempt);
			return attempt.created && !result.created ? {
				...result,
				created: true
			} : result;
		} catch (error) {
			if (!(error instanceof IcebergRestCatalogError) || error.kind !== "conflict" || attemptNumber >= retry.maxAttempts) throw error;
			await delay(retry.initialDelayMs * 2 ** (attemptNumber - 1));
		}
	});
}
// src/remote/sig_v4.ts
/** UTF-8 への変換に使う */
const ENCODER$1 = new TextEncoder();
/** ハッシュの 16 進数の桁数 */
const HEX_PAD_LENGTH = 2;
/** 日時の桁数 */
const DATE_PART_LENGTH = 2;
/** ヘッダーの値の中で 1 つの空白にまとめる空白文字 */
const HEADER_SPACE = /[\t\n\r ]+/gu;
/** 署名を付けないヘッダー。Authorization は署名の結果として作り、Host と
* x-amz-date とセッショントークンはこの処理が値を作る */
const UNSIGNED_HEADERS = /* @__PURE__ */ new Set([
	"authorization",
	"host",
	"x-amz-date",
	"x-amz-security-token"
]);
/** 1 バイトを 2 桁の 16 進数にする */
function hexOfBytes(bytes) {
	let text = "";
	for (const byte of bytes) text += byte.toString(16).padStart(HEX_PAD_LENGTH, "0");
	return text;
}
/** 文字列またはバイト列の SHA-256 を 16 進数で返す */
async function sha256Hex(data) {
	const bytes = typeof data === "string" ? ENCODER$1.encode(data) : new Uint8Array(data);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return hexOfBytes(new Uint8Array(digest));
}
/** HMAC-SHA256 の結果を返す */
async function hmacSha256(key, message) {
	const cryptoKey = await crypto.subtle.importKey("raw", key, {
		name: "HMAC",
		hash: "SHA-256"
	}, false, ["sign"]);
	return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, ENCODER$1.encode(message)));
}
/** 署名鍵を作る */
async function signingKeyOf(secretAccessKey, date, region, service) {
	return hmacSha256(await hmacSha256(await hmacSha256(await hmacSha256(ENCODER$1.encode(`AWS4${secretAccessKey}`), date), region), service), "aws4_request");
}
/** 日時を SigV4 の形式にする */
function amzDateOf(date) {
	if (Number.isNaN(date.getTime())) throw new RangeError("SigV4 date is invalid");
	const year = date.getUTCFullYear().toString().padStart(4, "0");
	const month = (date.getUTCMonth() + 1).toString().padStart(DATE_PART_LENGTH, "0");
	const day = date.getUTCDate().toString().padStart(DATE_PART_LENGTH, "0");
	const hour = date.getUTCHours().toString().padStart(DATE_PART_LENGTH, "0");
	const minute = date.getUTCMinutes().toString().padStart(DATE_PART_LENGTH, "0");
	const second = date.getUTCSeconds().toString().padStart(DATE_PART_LENGTH, "0");
	const datePart = `${year}${month}${day}`;
	return {
		timestamp: `${datePart}T${hour}${minute}${second}Z`,
		date: datePart
	};
}
/**
* URL のパスを正規化した URI にする
*
* URL のパスはセグメントごとに 1 回だけエンコードした形にする。URL の
* パスに入っているエスケープを解いてから、RFC 3986 の規則でエンコードし直す。
*/
function canonicalUriOf(url) {
	const { pathname } = url;
	if (pathname === "") return "/";
	return pathname.split("/").map((segment) => encodePathSegment(decodeURIComponent(segment))).join("/");
}
/** クエリを、キーと値の順に並べて正規化する */
function canonicalQueryOf(url) {
	const pairs = [...url.searchParams.entries()].map(([key, value]) => [encodeQueryValue(key), encodeQueryValue(value)]);
	pairs.sort(([leftKey, leftValue], [rightKey, rightValue]) => {
		const keyOrder = compareStrings(leftKey, rightKey);
		return keyOrder === 0 ? compareStrings(leftValue, rightValue) : keyOrder;
	});
	return pairs.map(([key, value]) => `${key}=${value}`).join("&");
}
/** 文字列の大小を、コードの順で比べる */
function compareStrings(left, right) {
	if (left < right) return -1;
	if (left > right) return 1;
	return 0;
}
/** ヘッダーの値を正規化する。前後の空白を除き、連続する空白を 1 つにする */
function normalizedHeaderValue(value) {
	return value.trim().replaceAll(HEADER_SPACE, " ");
}
/**
* リクエストに署名し、追加するヘッダーを返す
*
* `headers` に渡したヘッダーはすべて署名対象になる。Host、x-amz-date、
* x-amz-security-token はこの処理が作る。x-amz-content-sha256 のように
* 呼び出し側が渡したヘッダーはそのまま署名対象になる。
*/
async function signAwsRequest(request) {
	if (request.method === "") throw new TypeError("SigV4 method must not be empty");
	if (request.region === "" || request.service === "") throw new TypeError("SigV4 region and service must not be empty");
	if (request.credentials.accessKeyId === "" || request.credentials.secretAccessKey === "") throw new TypeError("SigV4 credentials must not be empty");
	const url = new URL(request.url);
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError(`unsupported URL protocol for SigV4: protocol=${url.protocol}`);
	const amzDate = amzDateOf(request.date ?? /* @__PURE__ */ new Date());
	const payloadHash = request.payloadHash ?? await sha256Hex(request.body ?? new Uint8Array(/* @__PURE__ */ new ArrayBuffer(0)));
	const headers = /* @__PURE__ */ new Map();
	const addHeader = (name, value) => {
		const lower = name.toLowerCase();
		const normalized = normalizedHeaderValue(value);
		const previous = headers.get(lower);
		headers.set(lower, previous === void 0 ? normalized : `${previous},${normalized}`);
	};
	for (const [name, value] of Object.entries(request.headers ?? {})) {
		const lower = name.toLowerCase();
		if (!UNSIGNED_HEADERS.has(lower)) addHeader(lower, value);
	}
	addHeader("host", url.host);
	addHeader("x-amz-date", amzDate.timestamp);
	if (request.credentials.sessionToken !== void 0) addHeader("x-amz-security-token", request.credentials.sessionToken);
	const sortedHeaders = [...headers.entries()].toSorted(([left], [right]) => compareStrings(left, right));
	const signedHeaders = sortedHeaders.map(([name]) => name).join(";");
	const canonicalHeaders = sortedHeaders.map(([name, value]) => `${name}:${value}\n`).join("");
	const canonicalRequest = [
		request.method.toUpperCase(),
		canonicalUriOf(url),
		canonicalQueryOf(url),
		canonicalHeaders,
		signedHeaders,
		payloadHash
	].join("\n");
	const scope = `${amzDate.date}/${request.region}/${request.service}/aws4_request`;
	const stringToSign = [
		"AWS4-HMAC-SHA256",
		amzDate.timestamp,
		scope,
		await sha256Hex(canonicalRequest)
	].join("\n");
	const signature = hexOfBytes(await hmacSha256(await signingKeyOf(request.credentials.secretAccessKey, amzDate.date, request.region, request.service), stringToSign));
	const result = {
		authorization: `AWS4-HMAC-SHA256 Credential=${request.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
		"x-amz-date": amzDate.timestamp
	};
	if (headers.has("x-amz-content-sha256")) result["x-amz-content-sha256"] = payloadHash;
	if (request.credentials.sessionToken !== void 0) result["x-amz-security-token"] = request.credentials.sessionToken;
	return result;
}
// src/remote/s3.ts
/** S3 のリクエストが失敗したことを表す例外 */
var S3ClientError = class extends Error {
	/** HTTP の状態 */
	status;
	/** S3 のエラーコード。応答から取れない場合は undefined */
	code;
	constructor(status, code, message) {
		super(message);
		this.name = "S3ClientError";
		this.status = status;
		this.code = code;
	}
};
/** HTTP の 404 */
const STATUS_NOT_FOUND = 404;
/** S3 のロケーションのスキーム */
const S3_SCHEME = "s3://";
/** URL の解決で特別な意味を持つ、ドットだけのパスセグメント */
const SPECIAL_PATH_SEGMENTS = /* @__PURE__ */ new Set([".", ".."]);
/**
* 仮想ホスト形式のバケット名に使える形式
*
* バケット名はホスト名の先頭に付くラベルになる。ホスト名として解釈できない
* 文字を含むと、別のホストや不正な URL になる。S3 のバケット名の規則に
* 合わせ、ドットで区切った各ラベルを英小文字、数字、ハイフンにする。
* 根拠: Amazon S3 のバケット名の規則と RFC 3986 の host の規則。
* 仕様は将来変更される可能性がある。
*/
const VIRTUAL_HOST_BUCKET = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/u;
/** 空の本文の SHA-256。S3 の HEAD に付ける */
const EMPTY_PAYLOAD_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
/**
* s3:// のロケーションを読む
*
* キーはスラッシュを含んでよい。バケットとキーのどちらかが空なら失敗する。
*/
function parseS3Uri(uri) {
	if (!uri.startsWith(S3_SCHEME)) throw new TypeError(`invalid s3 URI: expected s3://..., actual=${JSON.stringify(uri)}`);
	const rest = uri.slice(5);
	const slash = rest.indexOf("/");
	if (slash <= 0 || slash === rest.length - 1) throw new TypeError(`invalid s3 URI: expected s3://<bucket>/<key>, actual=${JSON.stringify(uri)}`);
	return {
		bucket: rest.slice(0, slash),
		key: rest.slice(slash + 1)
	};
}
/** エンドポイントの URL を検査し、末尾のスラッシュを除いたパスを返す */
function endpointPathOf(endpoint) {
	return (endpoint.pathname === "/" ? "" : endpoint.pathname).replace(/\/+$/u, "");
}
/**
* オブジェクトのバケットとキーを検査する
*
* parseS3Uri を通らない呼び出しでも、URL にできないロケーションを受け付けない。
*/
function validateLocation(addressing, location) {
	if (location.bucket === "") throw new TypeError("S3 bucket must not be empty");
	if (location.key === "") throw new TypeError("S3 object key must not be empty");
	if (location.bucket.includes("/") || SPECIAL_PATH_SEGMENTS.has(location.bucket)) throw new TypeError(`invalid S3 bucket: bucket=${JSON.stringify(location.bucket)}`);
	for (const segment of location.key.split("/")) if (SPECIAL_PATH_SEGMENTS.has(segment)) throw new TypeError(`invalid S3 object key: path segment ${JSON.stringify(segment)} is resolved by URL parsers, key=${JSON.stringify(location.key)}`);
	if (addressing === "virtual" && !VIRTUAL_HOST_BUCKET.test(location.bucket)) throw new TypeError(`invalid S3 bucket for virtual-host addressing: bucket=${JSON.stringify(location.bucket)}`);
}
/**
* オブジェクトの送り先の URL を作る
*
* パス形式ではバケットをパスに入れる。仮想ホスト形式ではバケットをホスト名の
* 先頭に付ける。どちらもキーの各セグメントをエンコードする。
*/
function s3ObjectUrlOf(endpoint, addressing, location) {
	const endpointUrl = new URL(endpoint);
	if (endpointUrl.protocol !== "http:" && endpointUrl.protocol !== "https:") throw new TypeError(`unsupported S3 endpoint protocol: protocol=${endpointUrl.protocol}`);
	if (endpointUrl.search !== "" || endpointUrl.hash !== "") throw new TypeError("S3 endpoint must not have a query or fragment");
	validateLocation(addressing, location);
	const basePath = endpointPathOf(endpointUrl);
	const encodedKey = encodeObjectKey(location.key);
	if (addressing === "path") return `${endpointUrl.origin}${basePath}/${encodePathSegment(location.bucket)}/${encodedKey}`;
	return `${endpointUrl.protocol}//${location.bucket}.${endpointUrl.host}${basePath}/${encodedKey}`;
}
/** S3 のエラー応答から、コードとメッセージを取り出す */
function parseS3Error(body) {
	const code = /<Code>(?<code>[^<]*)<\/Code>/u.exec(body)?.groups?.["code"];
	const message = /<Message>(?<message>[^<]*)<\/Message>/u.exec(body)?.groups?.["message"];
	return {
		...code === void 0 ? {} : { code },
		...message === void 0 ? {} : { message }
	};
}
/** 失敗した S3 の応答からエラーを作る */
async function errorOfResponse(response, method) {
	let code;
	let message;
	if (method !== "HEAD") try {
		const parsed = parseS3Error(await response.text());
		({code, message} = parsed);
	} catch {}
	const details = message === void 0 ? `status=${response.status}` : `status=${response.status}, message=${message}`;
	return new S3ClientError(response.status, code, `S3 ${method} request failed: ${details}`);
}
/** S3 互換オブジェクトストレージのクライアント */
var S3ObjectClient = class {
	#endpoint;
	#region;
	#credentials;
	#addressing;
	#fetch;
	#now;
	constructor(options) {
		const endpoint = new URL(options.endpoint);
		if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") throw new TypeError(`unsupported S3 endpoint protocol: protocol=${endpoint.protocol}`);
		if (endpoint.search !== "" || endpoint.hash !== "") throw new TypeError("S3 endpoint must not have a query or fragment");
		this.#endpoint = endpoint;
		this.#region = options.region;
		this.#credentials = options.credentials;
		this.#addressing = options.addressing ?? "path";
		this.#fetch = options.fetch ?? defaultFetch;
		this.#now = options.now ?? (() => /* @__PURE__ */ new Date());
	}
	/** 認証情報を取得する */
	#credentialsOf() {
		return typeof this.#credentials === "function" ? this.#credentials() : this.#credentials;
	}
	/** オブジェクトが存在すれば情報を返す。存在しなければ undefined を返す */
	async head(uri, options = {}) {
		const location = parseS3Uri(uri);
		const url = s3ObjectUrlOf(this.#endpoint.href, this.#addressing, location);
		const headers = { "x-amz-content-sha256": EMPTY_PAYLOAD_HASH };
		const signed = await signAwsRequest({
			method: "HEAD",
			url,
			headers,
			payloadHash: EMPTY_PAYLOAD_HASH,
			region: this.#region,
			service: "s3",
			credentials: await this.#credentialsOf(),
			date: this.#now()
		});
		const response = await this.#fetch(url, {
			method: "HEAD",
			headers: {
				...headers,
				...signed
			},
			...options.signal === void 0 ? {} : { signal: options.signal }
		});
		if (response.status === STATUS_NOT_FOUND) return;
		if (!response.ok) throw await errorOfResponse(response, "HEAD");
		const contentLength = response.headers.get("content-length");
		if (contentLength !== null && /^\d+$/u.test(contentLength)) return { size: BigInt(contentLength) };
		return {};
	}
	/** オブジェクトを読み込む。存在しなければ undefined を返す */
	async get(uri, options = {}) {
		const location = parseS3Uri(uri);
		const url = s3ObjectUrlOf(this.#endpoint.href, this.#addressing, location);
		const headers = { "x-amz-content-sha256": EMPTY_PAYLOAD_HASH };
		const signed = await signAwsRequest({
			method: "GET",
			url,
			headers,
			payloadHash: EMPTY_PAYLOAD_HASH,
			region: this.#region,
			service: "s3",
			credentials: await this.#credentialsOf(),
			date: this.#now()
		});
		const response = await this.#fetch(url, {
			method: "GET",
			headers: {
				...headers,
				...signed
			},
			...options.signal === void 0 ? {} : { signal: options.signal }
		});
		if (response.status === STATUS_NOT_FOUND) return;
		if (!response.ok) throw await errorOfResponse(response, "GET");
		return new Uint8Array(await response.arrayBuffer());
	}
	/** オブジェクトをアップロードする */
	async put(uri, body, options = {}) {
		const location = parseS3Uri(uri);
		const url = s3ObjectUrlOf(this.#endpoint.href, this.#addressing, location);
		const isBlob = body instanceof Blob;
		const payloadHashOption = options.payloadHash ?? (isBlob ? "unsigned" : "sha256");
		let payloadHash;
		if (payloadHashOption === "unsigned") payloadHash = "UNSIGNED-PAYLOAD";
		else if (isBlob) payloadHash = await sha256Hex(new Uint8Array(await body.arrayBuffer()));
		else payloadHash = await sha256Hex(body);
		const headers = { "x-amz-content-sha256": payloadHash };
		if (options.contentType !== void 0) headers["content-type"] = options.contentType;
		const signed = await signAwsRequest({
			method: "PUT",
			url,
			headers,
			payloadHash,
			region: this.#region,
			service: "s3",
			credentials: await this.#credentialsOf(),
			date: this.#now()
		});
		const fetchBody = body instanceof Blob ? body : new Uint8Array(body);
		const response = await this.#fetch(url, {
			method: "PUT",
			headers: {
				...headers,
				...signed
			},
			body: fetchBody,
			...options.signal === void 0 ? {} : { signal: options.signal }
		});
		if (!response.ok) throw await errorOfResponse(response, "PUT");
	}
};
// src/base64url.ts
/** URL-safe base64 のアルファベット */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** base64url の 1 文字に入るビット数のマスク (下位 6 bit) */
const SIX_BITS = 63;
/** 1 バイトに収めるためのマスク (下位 8 bit) */
const BYTE_MASK = 255;
/** URL-safe base64 の 1 文字を、6 bit の値に対応させる表 */
const VALUES = new Map(ALPHABET.split("").map((character, index) => [character, index]));
/**
* 復号したバイト列を UTF-8 の文字列として読む。読めなければ undefined を返す
*
* `ignoreBOM: true` を指定して、先頭の U+FEFF を除去しない。既定の `ignoreBOM: false` は
* 先頭の U+FEFF を BOM とみなして落とすため、U+FEFF で始まる文字列を往復させると
* 別の文字列になり、書き出した表現と一致しなくなる。U+FEFF も文字列の値の一部である。
*/
const UTF8_DECODER = new TextDecoder("utf-8", {
	fatal: true,
	ignoreBOM: true
});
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
*
* 書き直した出力は、連番の範囲に続けて置き換え元の連番の範囲を
* `-r<置き換え元の最初>-<置き換え元の最後>` の形で記録する。ここではセグメントとして
* 認識し、置き換え元の範囲は解釈しない。
*/
const SEALED_SEGMENT_PATTERN = /^tables\/(?<table>[A-Za-z0-9_-]{1,64})\/p\/(?<partition>[^/]+)\/(?<first>[0-9]{6,20})(?:-(?<last>[0-9]{6,20}))?(?:-r[0-9]+-[0-9]+)*\.parquet$/u;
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
		name: `ake:22c:${directory}`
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
	const lengths = new Uint32Array(values.length);
	let total = 0;
	for (const [index, value] of values.entries()) {
		const capacity = value.length * UTF8_MAX_BYTES_PER_UNIT;
		if (scratch.length < capacity) scratch = new Uint8Array(capacity);
		const { written } = ENCODER.encodeInto(value, scratch);
		lengths[index] = written;
		total += written;
	}
	const data = new Uint8Array(total);
	let offset = 0;
	for (const [index, value] of values.entries()) {
		const length = lengths[index] ?? 0;
		const { written } = ENCODER.encodeInto(value, data.subarray(offset, offset + length));
		if (written !== length) throw new Error(`encoded string length changed: expected=${length}, actual=${written}, index=${index}`);
		offset += written;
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
	/** ワーカーとの接続が失われたときに、外側のストアへ後始末を依頼する関数 */
	#onTerminate;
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
		this.#onTerminate = internal.onTerminate;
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
				protocolVersion: 22,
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
			if (opened?.kind !== "opened" || opened.protocolVersion !== 22) throw new Error("incompatible store worker: reload the application with matching assets");
			const openedStore = store;
			openedStore.#startupExpiryCandidates = Object.freeze(opened.startupExpiryCandidates);
			internalOperationsOf.set(openedStore, {
				advanceClock: async (ms) => {
					const value = await openedStore.#request({
						type: "advanceClock",
						ms
					});
					if (value.kind !== "done") throw new Error(`unexpected response: expected done, actual=${value.kind}`);
					openedStore.#ensureOpen();
				},
				terminate: () => {
					openedStore.#terminate();
				}
			});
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
	* テーブルを取得し、共有エンジンの登録を広げたかどうかと、拡張時の既定値を返す
	*
	* `table()` と同じ登録を行う。このタブの登録もカタログのレコードも無い初回の登録でも、
	* 別のタブが同じテーブルを旧スキーマで登録していれば、ワーカーはエンジンのスキーマを
	* 広げ、旧スキーマの未公開セグメントを確定させる。別のタブがすでに広げたときも、
	* このタブが先に commit する場合は、その既定値で旧セグメントを書き直す必要がある。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	async tableWithRegistration(name, schema, options = {}) {
		this.#ensureOpen();
		validateName("table name", name);
		const fields = fieldsOf(schema);
		const defaults = defaultsOf(fields, options.defaults);
		ensureRewritableDefaults(fields, defaults);
		const existing = this.#tables.get(name);
		const history = options.partitions === void 0 ? partitionHistoryOf(options.partition) : normalizePartitionHistory(options.partitions, options.defaultSpecId);
		const currentPartition = currentPartitionOf(history);
		const request = {
			type: "createTable",
			name,
			fields,
			...options.fieldIds === void 0 ? {} : { fieldIds: options.fieldIds },
			defaults,
			partition: currentPartition,
			...options.partitions === void 0 ? {} : {
				partitions: history.specs,
				defaultSpecId: history.currentSpecId
			}
		};
		const definition = tableDefinitionOf(request);
		if (existing !== void 0) {
			if (existing.type !== "table") throw tableKindMismatchError(name);
			if (options.fieldIds !== void 0 && !compatibleFieldIds(existing.fieldIds, options.fieldIds)) throw tableDefinitionConflict(name);
			if (existing.definition === definition) {
				const stale = this.#staleTables.has(name);
				const { extended, extensionDefaults } = await this.#registerTable(request);
				if (!stale) return {
					table: existing.table,
					extended,
					extensionDefaults
				};
				this.#staleTables.delete(name);
				const refreshed = new Table(name, fields, defaults, () => this.#batchRows.rows, (...arguments_) => {
					this.#append(...arguments_);
				}, () => {
					this.#ensureOpen();
				});
				this.#replaceTable(name, {
					type: "table",
					definition,
					fields,
					fieldIds: existing.fieldIds,
					partition: currentPartition,
					table: refreshed
				});
				this.#updateBatchRows();
				return {
					table: refreshed,
					extended: false,
					extensionDefaults: void 0
				};
			}
			if (!fieldsExtend(existing.fields, fields)) throw tableDefinitionConflict(name);
			const missing = missingDefaultsOf(existing.fields, fields, (column) => hasDefaultValue(defaults, column));
			if (missing.length > 0) throw new RangeError(`default value is required for a non-nullable added column: table=${name}, columns=${missing.join(",")}`);
			existing.table.flush();
			const { extended, extensionDefaults, fieldIds } = await this.#registerTable(request);
			const table = new Table(name, fields, defaults, () => this.#batchRows.rows, (...arguments_) => {
				this.#append(...arguments_);
			}, () => {
				this.#ensureOpen();
			});
			this.#replaceTable(name, {
				type: "table",
				definition,
				fields,
				fieldIds,
				partition: currentPartition,
				table
			});
			this.#staleTables.delete(name);
			this.#updateBatchRows();
			return {
				table,
				extended,
				extensionDefaults
			};
		}
		const { extended, extensionDefaults, fieldIds } = await this.#registerTable(request);
		const registered = this.#tables.get(name);
		if (registered?.type === "table" && registered.definition === definition) return {
			table: registered.table,
			extended,
			extensionDefaults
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
			fieldIds,
			partition: currentPartition,
			table
		});
		this.#staleTables.delete(name);
		this.#updateBatchRows();
		return {
			table,
			extended,
			extensionDefaults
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
	synchronizeTable(name, fields, partitions, defaultSpecId, fieldIds) {
		this.#ensureOpen();
		const existing = this.#tables.get(name);
		if (existing === void 0 || existing.type !== "table") return;
		const partition = partitions[defaultSpecId];
		if (partition === void 0) throw new RangeError(`invalid partition spec id: table=${name}, specId=${defaultSpecId}, history=${partitions.length}`);
		if (fieldIds.fields.length !== fields.length || !compatibleFieldIds(existing.fieldIds, fieldIds)) throw tableDefinitionConflict(name);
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
			fieldIds,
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
			fieldIds: existing.fieldIds,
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
	/** 登録と同じ応答で受け取った ID を返す。別のタブの後続の変更は混ぜない */
	fieldIdsOf(name) {
		this.#ensureOpen();
		const table = this.#tables.get(name);
		if (table === void 0) throw new Error(`table is not registered: table=${name}`);
		return table.fieldIds;
	}
	/**
	* 共有ワーカーの登録種別、別のタブがスキーマを広げたときの既定値、現在の field ID を読む
	*
	* このタブがまだ登録していないテーブルでも、別のタブが同じ共有エンジンへ登録して
	* いれば、その種別と既定値、field ID を返す。登録が無ければすべて undefined である。登録も
	* エンジンの変更も行わない。
	*
	* @internal 高レベル API の実装でだけ使う
	*/
	async inspectTableRegistration(name) {
		this.#ensureOpen();
		validateName("table name", name);
		const value = await this.#request({
			type: "inspectTable",
			name
		});
		if (value.kind !== "inspectedTable") throw new Error(`unexpected response: expected inspectedTable, actual=${value.kind}`);
		return {
			tableType: value.tableType,
			extensionDefaults: value.extensionDefaults,
			fieldIds: value.fieldIds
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
			...options.fieldIds === void 0 ? {} : { fieldIds: options.fieldIds },
			partition
		};
		const definition = tableDefinitionOf(request);
		const existing = this.#registeredTable(name, definition, "jsonTable");
		if (existing !== void 0) {
			if (options.fieldIds !== void 0 && !compatibleFieldIds(existing.fieldIds, options.fieldIds)) throw tableDefinitionConflict(name);
			return existing.table;
		}
		const { fieldIds } = await this.#registerTable(request);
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
			table,
			fieldIds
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
		if (result.kind !== "registered") throw new Error(`unexpected response: expected registered, actual=${result.kind}`);
		this.#startupExpiryCandidates = Object.freeze(result.startupExpiryCandidates);
		this.#ensureOpen();
		return result;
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
		const wireFields = resolvedFieldsOf(fields, this.fieldIdsOf(table));
		const value = await this.#request({
			type: "rewriteSegments",
			table,
			paths,
			fields: wireFields,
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
		await this.#releaseSnapshotLeases();
		try {
			await this.#request({ type: "close" });
		} finally {
			this.#terminate(/* @__PURE__ */ new Error("store is closed"), false);
		}
	}
	/** 閉じていない一覧が保持している読み取りリースをすべて解放する */
	async #releaseSnapshotLeases() {
		const releases = [...this.#snapshotReleases];
		this.#snapshotReleases.clear();
		await Promise.allSettled(releases.map((release) => release()));
	}
	/** ワーカーとの接続とタイマーを止め、以降の操作を受け付けないようにする */
	#terminate(error = /* @__PURE__ */ new Error("store is closed"), notify = true) {
		if (this.#closed) return;
		this.#closed = true;
		clearInterval(this.#flushTimer);
		this.#port.close();
		this.#tables.clear();
		this.#releaseSnapshotLeases();
		if (notify) try {
			this.#onTerminate?.();
		} catch {}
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
// src/iceberg/filter.ts
/** 32 bit 符号付き整数の最小値 */
const INT32_MIN = -0x80000000;
/** 32 bit 符号付き整数の最大値 */
const INT32_MAX = 0x7fffffff;
/** UTF-16 で 1 つのコード単位に収まる Unicode の最大のコードポイント (U+FFFF) */
const MAX_BMP_CODE_POINT = 65535;
/** フィルタで比べられる値かどうかを返す */
function isFilterScalar(value) {
	return typeof value === "boolean" || typeof value === "number" || typeof value === "bigint" || typeof value === "string" || value instanceof Uint8Array;
}
/** カラムの型に合う値かどうかを返す */
function valueMatchesType(type, value) {
	switch (type) {
		case "boolean": return typeof value === "boolean";
		case "int32": return typeof value === "number" && Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX;
		case "float32":
		case "float64": return typeof value === "number";
		case "int64": return typeof value === "bigint" && BigInt.asIntN(64, value) === value;
		case "string": return typeof value === "string";
		case "binary": return value instanceof Uint8Array;
		default: return false;
	}
}
/**
* 文字列を Unicode コードポイント順で比べる
*
* 根拠: Iceberg Expressions の "Comparisons"。string は UTF-8 のバイト列の符号なしの
* 辞書順で比べる。これは有効な文字列では Unicode コードポイント順と一致する。
* JavaScript の `<` は UTF-16 のコード単位で比べるため、BMP 外の文字と BMP の文字の
* 順序が逆になる。
*/
function compareStringsByCodePoint(left, right) {
	let leftIndex = 0;
	let rightIndex = 0;
	while (leftIndex < left.length && rightIndex < right.length) {
		const leftPoint = left.codePointAt(leftIndex) ?? 0;
		const rightPoint = right.codePointAt(rightIndex) ?? 0;
		if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
		leftIndex += leftPoint > MAX_BMP_CODE_POINT ? 2 : 1;
		rightIndex += rightPoint > MAX_BMP_CODE_POINT ? 2 : 1;
	}
	if (leftIndex < left.length) return 1;
	if (rightIndex < right.length) return -1;
	return 0;
}
/**
* 同じ型の値どうしを比べる
*
* NaN どうしは等しく、NaN と数値は順序を持たないため `undefined` を返す。
*/
function compareSameType(left, right) {
	if (typeof left === "bigint" && typeof right === "bigint") {
		if (left < right) return -1;
		return left > right ? 1 : 0;
	}
	if (typeof left === "number" && typeof right === "number") {
		const leftNaN = Number.isNaN(left);
		const rightNaN = Number.isNaN(right);
		if (leftNaN || rightNaN) return leftNaN && rightNaN ? 0 : void 0;
		if (left < right) return -1;
		return left > right ? 1 : 0;
	}
	if (typeof left === "boolean" && typeof right === "boolean") {
		if (left === right) return 0;
		return left ? 1 : -1;
	}
	if (typeof left === "string" && typeof right === "string") return compareStringsByCodePoint(left, right);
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
/**
* 行がフィルタに一致するかを、SQL と Iceberg の三値論理で評価する
*
* NULL との比較は不明 (undefined) になる。比較が不明なものへの `not` も不明であり、
* `and` / `or` / `not` は三値論理で計算する。最終的に true のときだけ、行はフィルタに一致する。
*/
function evaluateFilter(row, filter) {
	if ("and" in filter) {
		let result = true;
		for (const child of filter.and) {
			const childResult = evaluateFilter(row, child);
			if (childResult === false) return false;
			if (childResult === void 0) result = void 0;
		}
		return result;
	}
	if ("or" in filter) {
		let result = false;
		for (const child of filter.or) {
			const childResult = evaluateFilter(row, child);
			if (childResult === true) return true;
			if (childResult === void 0) result = void 0;
		}
		return result;
	}
	if ("not" in filter) {
		const childResult = evaluateFilter(row, filter.not);
		if (childResult === void 0) return;
		return !childResult;
	}
	const value = row[filter.column];
	if (filter.op === "isNull") return value === null || value === void 0;
	if (filter.op === "notNull") return value !== null && value !== void 0;
	if (!("value" in filter)) return false;
	if (value === null || value === void 0) return;
	if (typeof value !== typeof filter.value || value instanceof Uint8Array !== filter.value instanceof Uint8Array) return false;
	if (!isFilterScalar(value)) return false;
	const order = compareSameType(value, filter.value);
	switch (filter.op) {
		case "eq": return order === 0;
		case "lt": return order !== void 0 && order < 0;
		case "lte": return order !== void 0 && order <= 0;
		case "gt": return order !== void 0 && order > 0;
		case "gte": return order !== void 0 && order >= 0;
		default: return false;
	}
}
/**
* 行がフィルタに一致するかどうかを返す
*
* float32 のカラムを比べるときは、`normalizeFilter` でフィルタの値を 32 bit に
* 丸めてから渡す。
*/
function matchesFilter(row, filter) {
	return evaluateFilter(row, filter) === true;
}
/**
* フィルタの値を、カラムの型に合わせた形にする
*
* float32 のカラムの値は 32 bit の浮動小数点数に丸められている。フィルタの値も同じ
* 32 bit に丸めないと、`0.1` のような値がカラムの値と等しくならず、大小の比較も
* 境界でずれる。他の型は値をそのまま使う。
*/
function normalizeValueForType(type, value) {
	if (type === "float32" && typeof value === "number") return Math.fround(value);
	return value;
}
/**
* フィルタの値を、カラムの型に合わせて正規化する
*
* float32 のカラムを比べる前に呼ぶ。`validateFilter` を通したフィルタを渡す前提であり、
* 存在しないカラムはそのまま返す。
*/
function normalizeFilter(fields, filter) {
	if ("and" in filter) return { and: filter.and.map((child) => normalizeFilter(fields, child)) };
	if ("or" in filter) return { or: filter.or.map((child) => normalizeFilter(fields, child)) };
	if ("not" in filter) return { not: normalizeFilter(fields, filter.not) };
	if (!("value" in filter)) return filter;
	const field = fields.find((candidate) => candidate.name === filter.column);
	if (field === void 0) return filter;
	const value = normalizeValueForType(field.type, filter.value);
	if (Object.is(value, filter.value)) return filter;
	return {
		...filter,
		value
	};
}
/** NaN かどうかを返す。数値以外は NaN ではない */
function isNaNValue(value) {
	return typeof value === "number" && Number.isNaN(value);
}
/** エラーメッセージに載せる、フィルタの値の短い表現 */
function describeFilterValue(value) {
	if (typeof value === "string") return JSON.stringify(value);
	if (typeof value === "bigint") return `${value}n`;
	if (value instanceof Uint8Array) return `0x${Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
	return String(value);
}
/** フィルタの値がカラムの型に合うことを確かめる */
function assertValueMatchesType(column, type, value) {
	if (valueMatchesType(type, value)) return;
	throw new RangeError(`filter value does not match the column type: column=${column}, type=${type}, value=${describeFilterValue(value)}`);
}
/**
* 統計の文字列を UTF-8 として読むデコーダ
*
* 既定の `ignoreBOM: false` は先頭の U+FEFF を除去し、統計の下限と上限を実際の値と
* 異なる文字列にしてしまう。文字列の比較では U+FEFF も値の一部であるため、保持する。
*/
const BOUND_TEXT_DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
/** 統計の下限と上限から、カラムの値を読む */
function decodeBound(type, bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	switch (type) {
		case "boolean": return bytes.byteLength >= 1 ? bytes[0] !== 0 : void 0;
		case "int32": return bytes.byteLength >= 4 ? view.getInt32(0, true) : void 0;
		case "int64": return bytes.byteLength >= 8 ? view.getBigInt64(0, true) : void 0;
		case "float32": return bytes.byteLength >= 4 ? view.getFloat32(0, true) : void 0;
		case "float64": return bytes.byteLength >= 8 ? view.getFloat64(0, true) : void 0;
		case "string": return BOUND_TEXT_DECODER.decode(bytes);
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
	const field = fields.find((candidate) => candidate.name === filter.column);
	if (field === void 0) throw new RangeError(`unknown filter column: column=${filter.column}`);
	const fieldId = field.id;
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
	assertValueMatchesType(filter.column, field.type, filter.value);
	const filterValue = normalizeValueForType(field.type, filter.value);
	const lowerBytes = statistics.lowerBounds.get(fieldId);
	const upperBytes = statistics.upperBounds.get(fieldId);
	if (lowerBytes === void 0 || upperBytes === void 0) return true;
	const lower = decodeBound(field.type, lowerBytes);
	const upper = decodeBound(field.type, upperBytes);
	if (lower === void 0 || upper === void 0) return true;
	if (!valueMatchesType(field.type, lower) || !valueMatchesType(field.type, upper)) return true;
	if (isNaNValue(lower) || isNaNValue(upper)) return true;
	if (isNaNValue(filterValue)) return filter.op === "eq" || filter.op === "lte" || filter.op === "gte";
	switch (filter.op) {
		case "eq": {
			const lowerOrder = compareSameType(lower, filterValue);
			const upperOrder = compareSameType(upper, filterValue);
			return lowerOrder !== void 0 && upperOrder !== void 0 && lowerOrder <= 0 && upperOrder >= 0;
		}
		case "lt": {
			const lowerOrder = compareSameType(lower, filterValue);
			return lowerOrder !== void 0 && lowerOrder < 0;
		}
		case "lte": {
			const lowerOrder = compareSameType(lower, filterValue);
			return lowerOrder !== void 0 && lowerOrder <= 0;
		}
		case "gt": {
			const upperOrder = compareSameType(upper, filterValue);
			return upperOrder !== void 0 && upperOrder > 0;
		}
		case "gte": {
			const upperOrder = compareSameType(upper, filterValue);
			return upperOrder !== void 0 && upperOrder >= 0;
		}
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
	assertValueMatchesType(filter.column, field.type, filter.value);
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
			await deletePushStatesForDirectory(directory);
			return;
		}
		const catalog = await IcebergCatalog.open(catalogName);
		let pushStateError;
		try {
			await catalog.bindDirectory(directory, "destroy");
			await OpfsStorage.destroy(directory, catalogName);
			try {
				await deletePushStatesForDirectory(directory);
			} catch (error) {
				pushStateError = error instanceof Error ? error : /* @__PURE__ */ new Error("delete push states failed");
			}
		} finally {
			catalog.close();
		}
		await IcebergCatalog.delete(catalogName);
		if (pushStateError !== void 0) throw pushStateError;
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
	const where = input.where === void 0 ? void 0 : normalizeFilter(input.fields, input.where);
	const puffinCache = /* @__PURE__ */ new Map();
	for (const dataFile of input.dataFiles) {
		const statistics = dataFile.statistics === void 0 ? void 0 : fromCatalogStatistics(dataFile.statistics);
		if (where === void 0 || mayMatchStatistics(statistics, input.fields, where)) {
			const deleteFiles = input.deleteFiles.filter((file) => file.referencedDataFile === dataFile.relativePath);
			const fileRows = await readDataFile(input, dataFile, await deletedPositionsOf(input.directory, deleteFiles, dataFile.relativePath, puffinCache));
			for (const row of fileRows) if (where === void 0 || matchesFilter(row, where)) yield row;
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
		const [column] = result.columns;
		const values = column?.values ?? [];
		const validity = column?.validity;
		const deleteFiles = input.deleteFiles.filter((deleteFile) => deleteFile.referencedDataFile === dataFile.relativePath);
		const deleted = await deletedPositionsOf(input.directory, deleteFiles, dataFile.relativePath, puffinCache);
		for (let position = 0; position < values.length; position += 1) if (!deleted.has(String(position))) {
			if (validity !== void 0 && validity[position] === 0) throw new Error(`json payload is NULL: table=${input.table}, path=${dataFile.relativePath}, position=${position}`);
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
* 共有エンジンのスキーマが、要求したスキーマの先頭と一致しないかを返す
*
* カラムの数と名前だけを比較し、型、NULL の許容、field ID は後段のワーカーが照合する。
*/
function sharedSchemaDiffersFromRequest(shared, fields) {
	return shared.fields.length > fields.length || shared.fields.some((field, index) => fields[index]?.name !== field.name);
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
/** 既存テーブルの ID を復元できない場合は、新規テーブルとして登録しない */
function catalogFieldIds(name, record) {
	const ids = fieldIdsOfMetadata(record.metadataBytes);
	if (ids === void 0) throw new SchemaMismatchError(name);
	return ids;
}
const ROW_ID_FIELD_ID = 0x7fffff94;
const LAST_UPDATED_SEQUENCE_NUMBER_FIELD_ID = 0x7fffff93;
/**
* Parquet の Footer から、そのファイルに書かれたカラムの field ID と定義を読み取る
*
* 行リネージの予約カラムはテーブルのスキーマに含まれないため取り除く。field ID の
* 欠けたファイル、パーティション用カラムの無いファイル、ID や名前が重複するファイルからは
* 正しい対応を復元できないため undefined を返す。推測で ID を補わない。
*/
function parquetColumnFieldsOf(footer) {
	let partitionColumnId;
	const fields = [];
	for (const column of footer.columns) if (!(column.name === "_row_id" && column.fieldId === ROW_ID_FIELD_ID || column.name === "_last_updated_sequence_number" && column.fieldId === LAST_UPDATED_SEQUENCE_NUMBER_FIELD_ID)) {
		if (column.fieldId === void 0 || !isValidFieldId(column.fieldId)) return;
		if (column.name === "_ake_partition_start") {
			if (partitionColumnId !== void 0) return;
			partitionColumnId = column.fieldId;
		} else fields.push({
			name: column.name,
			id: column.fieldId,
			type: column.type,
			nullable: column.nullable,
			shredding: column.shredding
		});
	}
	if (partitionColumnId === void 0) return;
	const usedIds = /* @__PURE__ */ new Set([partitionColumnId]);
	const usedNames = /* @__PURE__ */ new Set();
	for (const field of fields) {
		if (usedIds.has(field.id) || usedNames.has(field.name)) return;
		usedIds.add(field.id);
		usedNames.add(field.name);
	}
	return {
		fields,
		partitionColumnId
	};
}
/**
* JSON テーブルの schema から、payload の VARIANT に書かれる Shredding の定義を作る
*
* Parquet の Footer に記録された定義と、キー、型、並びを照合するために使う。キーは
* schema.shredded の順に並び、型は対応する型付きカラムの型になる。jsonShreddedKeysOf が
* キーと型の対応を検証済みである。
*/
function jsonShreddingOf(schema) {
	const columns = jsonColumnsOf(schema);
	return jsonShreddedKeysOf(schema, columns).map((key) => {
		const column = columns.find((candidate) => candidate.key === key);
		if (column === void 0) throw new RangeError(`invalid shredded key: key has no typed column, key=${key}`);
		const { type } = column;
		if (type === "boolean" || type === "int64" || type === "float64" || type === "string") return {
			name: key,
			type
		};
		throw new RangeError(`invalid shredded key: timestamp columns cannot be shredded, key=${key}`);
	});
}
/** VARIANT の Shredding の定義が、キー、型、並びまで一致するかを返す */
function shreddingMatches(actual, expected) {
	return actual.length === expected.length && actual.every((shredded, index) => shredded.name === expected[index]?.name && shredded.type === expected[index]?.type);
}
/** 復旧したカラムが、登録しようとしているスキーマのカラムと一致するかを返す */
function recoveredFieldMatches(field, target, expectedShredding) {
	if (target === void 0 || field.name !== target.name || field.type !== target.type || field.nullable !== target.nullable) return false;
	if (target.type !== "variant") return true;
	return shreddingMatches(field.shredding ?? [], expectedShredding ?? []);
}
/**
* 復旧した複数のセグメントの field ID から、テーブルの登録に使う一組を選ぶ
*
* 初回の公開の前にスキーマを広げていると、セグメントごとにカラムの数が違う。最も
* ユーザーカラムの多いセグメントの並びを基準にし、ほかのセグメントのユーザーカラムが
* その先頭部分と名前も ID も一致すること、パーティション用カラムの ID がすべて同じ
* ことを確かめる。一致しない場合は undefined を返し、ID を推測で補わない。
*/
function recoveredFieldIdsOf(recovered) {
	let longest;
	for (const ids of recovered) if (longest === void 0 || ids.fields.length > longest.fields.length) longest = ids;
	if (longest === void 0) return;
	for (const ids of recovered) {
		if (ids.partitionColumnId !== longest.partitionColumnId) return;
		if (!ids.fields.every((field, index) => {
			const expected = longest.fields[index];
			return expected !== void 0 && expected.name === field.name && expected.id === field.id;
		})) return;
	}
	return {
		fields: longest.fields,
		partitionColumnId: longest.partitionColumnId
	};
}
/** 初回の公開前にカラムが増えた場合も、Parquet に書いた ID をそのまま使う */
function registeredSchemaOf(registered) {
	const fields = registered.kind === "scalar" ? fieldsOf(registered.schema) : fieldsForJson(registered.schema);
	return resolvedSchemaOf(fields, registered.fieldIds);
}
/** カラム定義の並びから、テーブルのスキーマを組み立てる */
function schemaOfFieldDefinitions(fields) {
	return Object.fromEntries(fields.map(({ name, nullable, type }) => [name, nullable ? `${type}?` : type]));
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
/**
* push の対象を検証し、状態のキーに使う接続先の指定と保存先をまとめる
*
* @internal 状態キーの生成を単体テストから確かめるために公開する
*/
function pushTargetOf(method, options) {
	if (typeof options.table !== "string" || options.table === "") throw new TypeError(`${method}.table must be a non-empty string`);
	if (!Array.isArray(options.namespace) || options.namespace.length === 0 || options.namespace.some((part) => typeof part !== "string" || part === "")) throw new TypeError(`${method}.namespace must be a non-empty array of non-empty strings`);
	if (typeof options.remoteTable !== "string" || options.remoteTable === "") throw new TypeError(`${method}.remoteTable must be a non-empty string`);
	if (options.remoteTable !== options.table) throw new TypeError(`${method}.remoteTable must match ${method}.table: expected=${options.table}, actual=${options.remoteTable}`);
	if (typeof options.catalog !== "object" || options.catalog === null || Array.isArray(options.catalog)) throw new TypeError(`${method}.catalog must be an object`);
	if (typeof options.catalog.uri !== "string" || options.catalog.uri === "") throw new TypeError(`${method}.catalog.uri must be a non-empty string`);
	if (options.catalog.warehouse !== void 0 && typeof options.catalog.warehouse !== "string") throw new TypeError(`${method}.catalog.warehouse must be a string`);
	if (typeof options.storage !== "object" || options.storage === null || Array.isArray(options.storage)) throw new TypeError(`${method}.storage must be an object`);
	if (typeof options.storage.endpoint !== "string" || options.storage.endpoint === "") throw new TypeError(`${method}.storage.endpoint must be a non-empty string`);
	if (typeof options.storage.region !== "string" || options.storage.region === "") throw new TypeError(`${method}.storage.region must be a non-empty string`);
	const storePath = normalizePushStorePath(options.storePath, method);
	const catalogBase = icebergRestCatalogBaseUri(options.catalog.uri);
	const storageBase = normalizePushStorageEndpoint(options.storage.endpoint);
	const warehouse = options.catalog.warehouse ?? "";
	const normalizedScope = JSON.stringify([
		catalogBase,
		warehouse,
		storageBase,
		options.storage.region
	]);
	return {
		table: options.table,
		namespace: options.namespace,
		...storePath === void 0 ? {} : { storePath },
		stateScope: normalizedScope
	};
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
/** 10 進の非負整数文字列を bigint にする。不正な場合は undefined を返す */
function parseNonNegativeBigInt(value) {
	if (!/^[0-9]+$/u.test(value)) return;
	return BigInt(value);
}
/**
* 削除ベクターの参照先と範囲を確かめる
*
* 参照するデータファイルが現在の版のデータファイルに存在すること、cardinality が
* 参照先の行数を超えないこと、offset と size が Puffin ファイル内に収まることを
* 確かめる。JS 側で明らかな不整合を拒否し、壊れた削除ベクターを Iceberg のカタログへ
* 公開しない。Rust 側の検証とは独立に、カタログへ渡す前の値を検査する。
*/
function validateDeletionVectors(table, deleteFiles, dataFiles) {
	if (deleteFiles.length === 0) return;
	const rowsByPath = /* @__PURE__ */ new Map();
	for (const file of dataFiles) if (file.rows !== void 0) rowsByPath.set(file.relativePath, file.rows);
	for (const file of deleteFiles) {
		const rows = rowsByPath.get(file.referencedDataFile);
		if (rows === void 0) throw new Error(`deletion vector references an unknown data file: table=${table}, dataFile=${file.referencedDataFile}, puffin=${file.puffinRelativePath}`);
		const cardinality = parseNonNegativeBigInt(file.cardinality);
		if (cardinality === void 0) throw new Error(`invalid deletion vector cardinality: table=${table}, puffin=${file.puffinRelativePath}, actual=${JSON.stringify(file.cardinality)}`);
		if (cardinality > rows) throw new Error(`deletion vector cardinality exceeds the data file rows: table=${table}, dataFile=${file.referencedDataFile}, expected<=${rows}, actual=${cardinality}`);
		const contentOffset = parseNonNegativeBigInt(file.contentOffset);
		const contentSize = parseNonNegativeBigInt(file.contentSizeInBytes);
		const puffinSize = parseNonNegativeBigInt(file.puffinSizeInBytes);
		if (contentOffset === void 0 || contentSize === void 0 || puffinSize === void 0) throw new Error(`invalid deletion vector range: table=${table}, puffin=${file.puffinRelativePath}, offset=${JSON.stringify(file.contentOffset)}, size=${JSON.stringify(file.contentSizeInBytes)}, puffinSize=${JSON.stringify(file.puffinSizeInBytes)}`);
		if (contentOffset + contentSize > puffinSize) throw new Error(`deletion vector range exceeds the puffin file: table=${table}, puffin=${file.puffinRelativePath}, offset=${contentOffset}, size=${contentSize}, puffinSize=${puffinSize}`);
	}
}
/**
* 削除ベクターの検証に使う、データファイルの行数を集める
*
* カタログの記録にある行数を先に取り、新しい出力のセグメントが持つ行数で上書きする。
* どちらにも無いファイルは検証できないため、含めない。
*/
function deletionVectorDataFilesOf(segments, catalogFiles) {
	const rowsByPath = /* @__PURE__ */ new Map();
	for (const file of catalogFiles ?? []) {
		const rows = parseNonNegativeBigInt(file.recordCount);
		if (rows !== void 0) rowsByPath.set(file.relativePath, rows);
	}
	for (const segment of segments) if (segment.rows !== void 0) rowsByPath.set(segment.path, segment.rows);
	return [...rowsByPath].map(([relativePath, rows]) => ({
		relativePath,
		rows
	}));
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
/**
* コンパクションの書き換えが確定させた出力セグメントだけを返す
*
* 書き換えの前後の一覧の差分で求めると、書き換えの間に別のタブの追記やエンジンの
* tick で確定したセグメントも出力に含まれる。それらを出力と誤認すると、公開に
* 失敗したときに退役させて行を失う。書き換えが返した出力パスに一致するものだけを
* 選ぶ。
*/
function compactionOutputsOf(segments, outputPath) {
	if (outputPath === void 0) return [];
	return segments.filter((segment) => segment.path === outputPath);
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
	/** 進行中の close の結果。二重に呼ばれた場合は同じ完了を待つ */
	#closing;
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
			const termination = { store: void 0 };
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
				...internal.initialWallOffsetMs === void 0 ? {} : { initialWallOffsetMs: internal.initialWallOffsetMs },
				onTerminate: () => {
					const current = termination.store;
					if (current !== void 0) current.#onWorkerTerminated();
				}
			});
			const icebergStore = new IcebergStore(store, catalog, options.directory, catalogName, encryption, unsupportedOptions, compaction, snapshotRetention, retention, await startupExpiryCandidatesOf(catalog, store, retention.maxAgeMs, tableAges));
			termination.store = icebergStore;
			const runningStore = store;
			registerStoreInternalOperations(icebergStore, {
				advanceClock: (ms) => storeInternalOperations(runningStore).advanceClock(ms),
				terminate: () => {
					storeInternalOperations(runningStore).terminate();
				}
			});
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
		const shared = await this.#store.inspectTableRegistration(name);
		if (shared.tableType === "createJsonTable") throw new TableKindMismatchError(name);
		if (shared.tableType === "createTable" && shared.fieldIds !== void 0 && sharedSchemaDiffersFromRequest(shared.fieldIds, fields)) throw new SchemaMismatchError(name, "shared engine registration differs");
		const record = await this.#catalog.load(name);
		this.#ensureCatalogKind(name, record, "scalar");
		const change = await this.#schemaChangeOf(registered, record, fields, defaults);
		if (change === "mismatch") throw new SchemaMismatchError(name);
		let sharedExtensionDefaults;
		if (record === void 0 && registered === void 0) sharedExtensionDefaults = shared.extensionDefaults;
		const recovered = record === void 0 && registered === void 0 ? await this.#recoveredSegmentStateOf(name, fields, "scalar") : void 0;
		if (recovered !== void 0) {
			const recoveryDefaults = mergeDefaults(sharedExtensionDefaults ?? {}, defaults);
			if (missingDefaultsOf(fields.slice(0, recovered.shortestFields), fields, (column) => hasDefaultValue(recoveryDefaults, column)).length > 0) throw new SchemaMismatchError(name);
		}
		const { partitions, fieldIds } = this.#registrationFor(name, record, partition, fields, recovered?.fieldIds);
		ensureRetentionCovers(name, partitions.specs, age);
		const registration = await this.#store.tableWithRegistration(name, schema, {
			defaults,
			partition,
			partitions: partitions.specs,
			defaultSpecId: partitions.currentSpecId,
			...fieldIds === void 0 ? {} : { fieldIds }
		}).catch((error) => registrationErrorOf(name, error));
		const inherited = record === void 0 ? registration.extensionDefaults : void 0;
		this.#tables.set(name, {
			kind: "scalar",
			schema,
			fieldIds: this.#store.fieldIdsOf(name),
			defaults: inherited === void 0 ? defaults : mergeDefaults(inherited, defaults),
			partitions
		});
		if (change === "extend" || registration.extended || inherited !== void 0 || recovered?.needsRewrite === true) this.#pendingSchemaChanges.add(name);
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
		await this.#ensureJsonSchemaMatches(name, record, schema);
		if (registered !== void 0 && jsonTableSchemaDefinitionOf(registered.schema) !== jsonTableSchemaDefinitionOf(schema)) throw new SchemaMismatchError(name);
		if (record === void 0 && registered === void 0) {
			if ((await this.#store.inspectTableRegistration(name)).tableType === "createTable") throw new TableKindMismatchError(name);
		}
		const recovered = record === void 0 && registered === void 0 ? await this.#recoveredSegmentStateOf(name, fieldsForJson(schema), "json", jsonShreddingOf(schema)) : void 0;
		const { partitions, fieldIds } = this.#registrationFor(name, record, partition, [], recovered?.fieldIds);
		if (partitions.specs.length !== 1) throw new PartitionSpecMismatchError(name);
		ensureRetentionCovers(name, partitions.specs, age);
		const table = await this.#store.jsonTable(name, schema, {
			partition,
			...fieldIds === void 0 ? {} : { fieldIds }
		}).catch((error) => registrationErrorOf(name, error));
		this.#tables.set(name, {
			kind: "json",
			schema,
			partitions,
			fieldIds: this.#store.fieldIdsOf(name)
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
			if (await this.#catalog.load(name) === void 0) throw new Error(`partition evolution requires a published table: table=${name}`);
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
				...registered,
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
	/** ストアとカタログ、このディレクトリの送信状態を破棄する */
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
	* 新規登録と区別し、既存のスキーマを読めなければ登録を拒否する。
	*/
	#ensureCatalogKind(name, record, kind) {
		if (record === void 0) return;
		const catalogKind = tableKindOfMetadata(record.metadataBytes);
		if (catalogKind === void 0) throw new SchemaMismatchError(name);
		if (catalogKind !== kind) throw new TableKindMismatchError(name);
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
	/** Iceberg のスキーマに加え、VARIANT の内部で型付きのカラムに切り出す構成も照合する */
	async #ensureJsonSchemaMatches(name, record, schema) {
		const fields = fieldsForJson(schema);
		if (record === void 0) return;
		if (!await matchesIcebergSchema(record, fields)) throw new SchemaMismatchError(name);
		ensureShreddingMatches(record, schema);
	}
	/**
	* カタログの metadata.json の partition spec の履歴を、指定したカラム定義と突き合わせて読む
	*
	* 履歴のすべての spec がカラム定義と整合し、記録した field ID と名前が、履歴全体で
	* 組み立て直した spec と一致することを確かめる。一致しないと、field ID と名前の対応が
	* 変わって古いデータファイルを誤って読むため、[`PartitionSpecMismatchError`] にする。
	*/
	#catalogPartitionHistoryOf(name, record, fields, ids) {
		const history = partitionHistoryOfMetadata(record.metadataBytes, ids);
		if (history === void 0) throw new PartitionSpecMismatchError(name);
		try {
			for (const spec of history.specs) validatePartition(spec, fields);
		} catch {
			throw new PartitionSpecMismatchError(name);
		}
		const recorded = partitionSpecsOfMetadata(record.metadataBytes);
		if (recorded === void 0 || recorded.length !== history.specs.length) throw new PartitionSpecMismatchError(name);
		const expected = expectedPartitionSpecs(history.specs, ids);
		for (const [index, actual] of recorded.entries()) {
			const expectedSpec = expected[index];
			if (expectedSpec === void 0 || !isSameMetadataPartitionSpec(actual, expectedSpec)) throw new PartitionSpecMismatchError(name);
		}
		return history;
	}
	/**
	* カタログにレコードの無いテーブルについて、復旧した未公開セグメントから field ID を読み取る
	*
	* 初回の公開の前にスキーマを広げると、古いスキーマのセグメントが未公開のまま残る。
	* 再起動するとエンジンの登録が消えているため、Footer に書かれた field ID を登録へ
	* 渡さないと、エンジンがカラムの順番で ID を振り直し、古いセグメントの ID と食い違って
	* commit が恒久的に失敗する。ID は最も長いセグメントから採り、ほかのセグメントの
	* ユーザーカラムがその先頭部分と一致することと、パーティション用カラムの ID が同じ
	* ことを確かめる。
	*
	* 各セグメントのユーザーカラムは、現在のスキーマの先頭部分と名前・型・NULL の許容まで
	* 一致しなければならない。現在のスキーマより長いセグメントや、末尾への追加にならない
	* セグメントは、狭いスキーマや別のスキーマでの再登録を許さずに [`SchemaMismatchError`]
	* にする。スカラーカラムのテーブルでは、現在のスキーマより短い古いスキーマのセグメントを
	* `needsRewrite` で知らせ、commit 時の書き直しの対象にする。JSON テーブルはスキーマを
	* 広げられないため、列数が違うセグメントも [`SchemaMismatchError`] にする。ID を
	* セグメントが無い場合だけ undefined を返す。Footer の読み取り・復号に失敗した場合や、
	* ID が不正な場合、セグメントの間で ID が食い違う場合は、位置で採番した登録を残さない
	* よう、登録の前にエラーにする。
	*/
	async #recoveredSegmentStateOf(name, targetFields, kind, expectedShredding) {
		const snapshot = await this.#store.snapshot();
		try {
			const parsedSegments = [];
			const segments = snapshot.segments.filter((segment) => segment.table === name);
			for (const segment of segments) {
				const file = await snapshot.getFile(segment);
				const source = this.#encryption === void 0 ? file : await decryptParquet(file, this.#encryption);
				const parsed = parquetColumnFieldsOf(await readParquetFooter(source));
				if (parsed === void 0) throw new SchemaMismatchError(name);
				parsedSegments.push(parsed);
			}
			if (parsedSegments.length === 0) return;
			for (const parsed of parsedSegments) for (const [index, field] of parsed.fields.entries()) if (!recoveredFieldMatches(field, targetFields[index], expectedShredding)) throw new SchemaMismatchError(name);
			if (kind === "json" && parsedSegments.some((parsed) => parsed.fields.length !== targetFields.length)) throw new SchemaMismatchError(name);
			const fieldIds = recoveredFieldIdsOf(parsedSegments.map((parsed) => ({
				fields: parsed.fields.map(({ name: fieldName, id }) => ({
					name: fieldName,
					id
				})),
				partitionColumnId: parsed.partitionColumnId
			})));
			if (fieldIds === void 0) throw new SchemaMismatchError(name);
			const needsRewrite = parsedSegments.some((parsed) => parsed.fields.length !== targetFields.length);
			let shortestFields = Number.POSITIVE_INFINITY;
			for (const parsed of parsedSegments) shortestFields = Math.min(shortestFields, parsed.fields.length);
			return {
				fieldIds,
				needsRewrite,
				shortestFields
			};
		} finally {
			await snapshot.close();
		}
	}
	/**
	* スキーマの照合に使ったレコードから、ID と partition spec の履歴を一緒に復元する
	*
	* 登録済みのテーブルは、このストアが保持している履歴を使う。まだ登録していない場合は
	* カタログの metadata.json から履歴を読む。どちらの場合も、登録しようとしている現在の
	* spec が履歴の現在の spec と同じでなければ、[`PartitionSpecMismatchError`] にする。
	* spec を変えるときは `alterPartition` を使う。
	*/
	#registrationFor(name, record, partition, fields, recoveredFieldIds) {
		const registered = this.#tables.get(name);
		let fieldIds = registered?.fieldIds ?? recoveredFieldIds;
		let partitions = registered?.partitions;
		if (record !== void 0) {
			const catalogIds = catalogFieldIds(name, record);
			if (fieldIds !== void 0 && !compatibleFieldIds(fieldIds, catalogIds)) throw new SchemaMismatchError(name);
			if (fieldIds === void 0 || fieldIds.fields.length < catalogIds.fields.length) fieldIds = catalogIds;
			partitions ??= this.#catalogPartitionHistoryOf(name, record, fields, catalogIds);
		}
		partitions ??= partitionHistoryOf(partition);
		if (!isSamePartitionDefinition(currentPartitionOf(partitions), partition)) throw new PartitionSpecMismatchError(name);
		return {
			partitions,
			...fieldIds === void 0 ? {} : { fieldIds }
		};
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
		const catalogIds = catalogFieldIds(name, record);
		if (!compatibleFieldIds(registered.fieldIds, catalogIds)) throw new SchemaMismatchError(name);
		let fields;
		let adoptedSchema;
		let schemaPublished = false;
		if (registered.kind === "scalar") {
			const memoryFields = fieldsOf(registered.schema);
			const catalogFields = userFieldsOfMetadata(record.metadataBytes);
			if (catalogFields === void 0) throw new SchemaMismatchError(name);
			if (isSameFieldDefinitions(memoryFields, catalogFields)) {
				fields = memoryFields;
				schemaPublished = true;
			} else if (fieldsExtend(memoryFields, catalogFields)) {
				adoptedSchema = schemaOfFieldDefinitions(catalogFields);
				fields = fieldsOf(adoptedSchema);
				schemaPublished = true;
			} else if (fieldsExtend(catalogFields, memoryFields)) fields = memoryFields;
			else throw new PartitionSpecMismatchError(name);
		} else {
			await this.#ensureJsonSchemaMatches(name, record, registered.schema);
			fields = [];
		}
		const catalogHistory = this.#catalogPartitionHistoryOf(name, record, fields, catalogIds);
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
			if (registered.kind === "scalar") this.#store.synchronizeTable(name, fields, specs, currentSpecId, adoptedSchema === void 0 ? registered.fieldIds : catalogIds);
			if (registered.kind === "scalar" && adoptedSchema !== void 0) {
				this.#tables.set(name, {
					kind: "scalar",
					schema: adoptedSchema,
					fieldIds: catalogIds,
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
		}
		if (schemaPublished && this.#pendingSchemaChanges.delete(name)) this.#pendingSchemaAdoptions.add(name);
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
			if (result.replaced !== paths.length) throw new Error(`cannot rewrite every input of a table for a schema change: table=${table}, inputs=${paths.length}, replaced=${result.replaced}`);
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
	async #rewriteUnpublishedSegments(table, snapshot, retainedPaths, currentDataPaths, schema, defaults, rewrittenPaths, outputPaths, preRetiredPaths) {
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
			await this.#catalog.publishMaintenance([], /* @__PURE__ */ new Map(), /* @__PURE__ */ new Set([result.path]));
			preRetiredPaths.add(result.path);
			if (result.replaced !== paths.length) throw new Error(`cannot rewrite every input of an unpublished segment for a schema change: table=${table}, inputs=${paths.length}, replaced=${result.replaced}, paths=${JSON.stringify(paths)}`);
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
		const preRetiredPaths = /* @__PURE__ */ new Set();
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
				if (registered?.kind === "scalar") await this.#rewriteUnpublishedSegments(table, before, retainedPaths, currentDataPaths, registered.schema, registered.defaults, rewrittenUnpublishedPaths, unpublishedOutputPaths, preRetiredPaths);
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
				replacedUnpublished,
				preRetiredPaths
			};
		} catch (error) {
			try {
				await after?.close();
			} catch {}
			try {
				await retireFailedRewriteOutputs(this.#catalog, this.#store, [...catalogOutputPaths, ...unpublishedOutputPaths]);
			} finally {
				await before.close();
			}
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
			try {
				await this.#catalog.forgetRetiredFiles([...rewrite.preRetiredPaths]);
			} catch {}
			await this.#finalizeSupersededSegments(rewrite.replacedUnpublished.map((segment) => segment.path));
			return published;
		} finally {
			try {
				await rewrite.after.close();
			} finally {
				await rewrite.before.close();
			}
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
	/** カタログの書き込みロックの下で、新しい版、期限切れの版、削除待ちを原子的に更新する */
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
		for (const record of records) if (!this.#pendingSchemaChanges.has(record.table)) this.#pendingPartitionChanges.delete(record.table);
	}
	/** 公開済みのスキーマで削除の版を作るときに使える spec の履歴を返す */
	#partitionsForDeletion(record, registered) {
		if (registered !== void 0 && !this.#pendingSchemaChanges.has(record.table)) return registered;
		const history = partitionHistoryOfMetadata(record.metadataBytes);
		if (history === void 0) throw new PartitionSpecMismatchError(record.table);
		return history;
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
		if (!current.dataFiles.every((file) => file.firstRowId !== void 0 && file.addedSnapshotId !== void 0 && file.dataSequenceNumber !== void 0) || (current.deleteFiles ?? []).some((file) => file.addedSnapshotId === void 0 || file.dataSequenceNumber === void 0)) return;
		const expired = (file) => {
			const end = partitionEndOf(file, specOf);
			return end !== void 0 && end <= deadline;
		};
		const versions = partitionSnapshotsByData(await this.#catalog.listVersions(table), expired);
		if (versions.expired.length === 0) return;
		const snapshots = this.#previousVersions(versions.retained);
		const removed = new Set(current.dataFiles.filter(expired).map((file) => file.relativePath));
		const partitions = this.#partitionsForDeletion(current, history);
		const args = [
			snapshots.retained,
			currentPartitionOf(partitions),
			partitions.specs,
			partitions.currentSpecId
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
		const retiredFiles = await this.#catalog.retiredFiles();
		if (retiredFiles.length === 0) return;
		const retainedPaths = await this.#allRetainedPathsOf();
		const pending = retiredFiles.filter((path) => !retainedPaths.has(path));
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
	/** カタログの全テーブルについて、どの版かが参照しているファイルを返す */
	async #allRetainedPathsOf() {
		const paths = /* @__PURE__ */ new Set();
		for (const table of await this.#catalog.listTables()) for (const record of await this.#catalog.listVersions(table)) {
			for (const path of dataPathsOf(record)) paths.add(path);
			for (const file of record.deleteFiles ?? []) paths.add(file.puffinRelativePath);
		}
		return paths;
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
		if (deleteFilesForBuild !== void 0) validateDeletionVectors(table, deleteFilesForBuild, deletionVectorDataFilesOf(snapshot.segments, latestMetadata?.dataFiles));
		return {
			record: toIcebergCatalogRecord(await buildIcebergFromFields({
				directory: this.#directory,
				encryption: this.#encryption,
				table,
				snapshot,
				version,
				...registeredSchemaOf(registered),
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
				try {
					await before.close();
				} finally {
					await after.close();
				}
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
			if (schemaRewrite !== void 0) try {
				await this.#catalog.forgetRetiredFiles([...schemaRewrite.preRetiredPaths]);
			} catch {}
			await this.#finalizeSupersededSegments(supersededInputPaths);
			await this.#reclaimFiles();
		} finally {
			await release();
		}
	}
	/**
	* ローカルのテーブルをリモートの Iceberg REST Catalog と S3 へ送信する
	*
	* このストアのローカルのスナップショットを開き、指定したテーブルをリモートへ
	* 書き込む。初回はローカルの全データを送信し、2 回目以降は前回の送信以降に
	* 増えたデータだけを追記する。リモートの既存の manifest は引き継ぐため、
	* 別のクライアントが追加した行も残る。同じスナップショットを再び送信しても、
	* リモートへ重複した commit は送らない。
	*
	* ローカルとリモートはどちらも format-version 3 に限る。前回の送信から
	* いずれかのテーブル UUID や既存のカラムと partition field の ID の対応が
	* 変わった場合は拒否する。削除ベクター、暗号化ストア、暗号化されたリモートテーブルは
	* 未対応である。
	* 前回の送信以降にローカルのファイルが置き換えられた場合、partition spec の
	* 履歴がある場合、リモートに削除 manifest がある場合はエラーにする。
	*
	* 保存済みの状態が使えない場合は PushStateResetRequiredError で失敗する。
	* resetPushState() で宛先の状態をリセットしてからやり直す。
	*/
	async push(options) {
		if (this.#closed) throw new Error("store is closed");
		validateOptions("Store.push", options, [
			"table",
			"namespace",
			"remoteTable",
			"storePath",
			"catalog",
			"storage",
			"conflictRetry"
		]);
		const target = pushTargetOf("Store.push", options);
		if (this.#encryption !== void 0) throw new Error("Store.push is not supported for encrypted stores");
		const catalog = await IcebergRestCatalogClient.connect(options.catalog);
		const storage = new S3ObjectClient(options.storage);
		const snapshot = await this.snapshot();
		try {
			return await pushTable({
				snapshot,
				table: target.table,
				target: {
					catalog,
					storage,
					namespace: target.namespace,
					table: target.table,
					...target.storePath === void 0 ? {} : { storePath: target.storePath }
				},
				stateScope: target.stateScope,
				...options.conflictRetry === void 0 ? {} : { conflictRetry: options.conflictRetry }
			});
		} finally {
			await snapshot.close();
		}
	}
	/**
	* 宛先の送信状態を消して、次回の送信を初回として扱えるようにする
	*
	* 保存済みの状態が使えない場合や、前回の送信先を作り直した場合に呼ぶ。状態は宛先ごとに
	* 分かれており、ほかの宛先の状態は残る。ローカルのデータには触れず、リモートにも
	* 通信しない。次回の送信はすべてのファイルを送信するため、リモートに行が残っていれば
	* 重複する。
	*/
	async resetPushState(options) {
		if (this.#closed) throw new Error("store is closed");
		validateOptions("Store.resetPushState", options, [
			"table",
			"namespace",
			"remoteTable",
			"storePath",
			"catalog",
			"storage"
		]);
		const target = pushTargetOf("Store.resetPushState", options);
		await clearPushState(this.#directory, target, target.stateScope);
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
				const releasing = release();
				try {
					await inner.close();
				} finally {
					await releasing;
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
			const fields = catalogFieldsOf(record);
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
		return this.#readStream(tableName, options.where);
	}
	/** スナップショットを開いたまま、行を 1 ファイルずつ返す */
	async *#readStream(tableName, where) {
		const snapshot = await this.snapshot({ decrypt: true });
		try {
			const record = snapshot.records.get(tableName);
			if (record === void 0) return;
			const fields = catalogFieldsOf(record);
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
				const schema = resolvedSchemaOfMetadata(record.metadataBytes);
				if (schema === void 0) throw new SchemaMismatchError(tableName);
				const partitions = this.#partitionsForDeletion(record, current.partitions);
				const scanFields = current.kind === "scalar" ? schema.fields : jsonColumnsOf(current.schema);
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
				validateDeletionVectors(tableName, deleteFiles, deletionVectorDataFilesOf(tableSegments, record.dataFiles));
				const snapshots = this.#previousVersions(await this.#catalog.listVersions(tableName));
				const built = await buildIcebergFromFields({
					directory: this.#directory,
					encryption: this.#encryption,
					table: tableName,
					snapshot: tableSnapshot,
					version: record.version + 1,
					previous: record,
					retained: snapshots.retained,
					...schema,
					operation: "delete",
					deleteFiles,
					properties: shreddingPropertiesOf(current),
					partition: currentPartitionOf(partitions),
					partitions: partitions.specs,
					defaultSpecId: partitions.currentSpecId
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
			for (const table of published) {
				this.#pendingSchemaChanges.delete(table);
				this.#pendingPartitionChanges.delete(table);
			}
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
				if (complete && (record.deleteFiles ?? []).some((file) => file.addedSnapshotId === void 0 || file.dataSequenceNumber === void 0)) complete = false;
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
				const outputs = compactionOutputsOf(after.segments, result.path);
				if (result.compacted > 0 && outputs.length === 0) throw new Error(`compaction output is missing from the sealed segments: path=${result.path ?? "undefined"}, compacted=${result.compacted}`);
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
	* ワーカーとの接続が失われたときに、このストアの後始末をする
	*
	* 開いているスナップショットの読み取りロックを解放し、背景処理を止めてカタログを閉じる。
	* ワーカーが止まった後はコミットも公開もできないため、close() の公開処理は行わない。
	*/
	#onWorkerTerminated() {
		if (this.#closed) return;
		this.#closed = true;
		if (this.#backgroundTaskTimer !== void 0) {
			clearInterval(this.#backgroundTaskTimer);
			this.#backgroundTaskTimer = void 0;
		}
		const releases = [...this.#snapshotReleases];
		this.#snapshotReleases.clear();
		Promise.allSettled(releases.map((closeSnapshot) => closeSnapshot()));
		this.#catalog.close();
		openCatalogNames.delete(this.#catalogName);
	}
	/**
	* ストアを閉じ、カタログが参照していない Parquet を回収してからカタログを閉じる
	*
	* ほかのタブが同じストアを開いている場合は、ファイルの安全性を優先して回収しない。
	*/
	close() {
		if (this.#closing !== void 0) return this.#closing;
		if (this.#closed) return Promise.resolve();
		this.#closed = true;
		this.#closing = this.#close();
		return this.#closing;
	}
	/** ストアを閉じる本体。二重に実行しないよう、呼び出しは close() が直列化する */
	async #close() {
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
// src/remote/auth.ts
/** bearer token を Authorization ヘッダーに付ける認証プロバイダー */
function bearerAuth(token) {
	return { async authorize() {
		const value = typeof token === "function" ? await token() : token;
		if (value === "") throw new TypeError("bearer token must not be empty");
		return { authorization: `Bearer ${value}` };
	} };
}
/** SigV4 でリクエストを署名する認証プロバイダー */
function sigV4Auth(options) {
	return { async authorize(request) {
		const credentials = typeof options.credentials === "function" ? await options.credentials() : options.credentials;
		let { headers } = request;
		let payloadHash;
		if (options.includeContentSha256 === true) {
			payloadHash = await sha256Hex(request.body ?? new Uint8Array(/* @__PURE__ */ new ArrayBuffer(0)));
			headers = {
				...headers,
				"x-amz-content-sha256": payloadHash
			};
		}
		return signAwsRequest({
			method: request.method,
			url: request.url,
			headers,
			...payloadHash === void 0 ? {} : { payloadHash },
			...request.body === void 0 ? {} : { body: request.body },
			region: options.region,
			service: options.service,
			credentials,
			...options.now === void 0 ? {} : { date: options.now() }
		});
	} };
}
export { IcebergRestCatalogError, IcebergRestProtocolError, JsonTable, PartitionSpecMismatchError, PushStateResetRequiredError, RetentionShorterThanPartitionUnitError, S3ClientError, SchemaMismatchError, SnapshotOpenError, IcebergStore as Store, StoreEncryptionError, Table, TableKindMismatchError, UnpublishedSegmentsError, UnsupportedFormatError, bearerAuth, isStoreRetentionConflictError, sigV4Auth };
