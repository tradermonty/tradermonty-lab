// src/schema.ts
/** テーブル名・ディレクトリ名として使える名前の形式 */
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;
/** カラムの既定値を検証し、カラム名ごとの対応にする */
/**
* 書き直しのときに Wasm へ渡せない既定値を、登録の時点で拒否する
*
* `binary` の既定値は、Parquet の書き直しで値を埋める経路がない。登録を許すと、
* カラム追加のコミットで初めて失敗し、自動コミットが毎周期失敗し続ける。
*/
function ensureRewritableDefaults(fields, defaults) {
	for (const field of fields) if (defaults[field.name] !== void 0 && field.type === "binary") throw new RangeError(`binary default is not supported: column=${field.name}`);
}
function defaultsOf(fields, defaults) {
	const values = {};
	for (const [name, value] of Object.entries(defaults ?? {})) {
		const field = fields.find((candidate) => candidate.name === name);
		if (field === void 0) throw new RangeError(`default value is given for an unknown column: column=${name}`);
		const validated = validateDefault(field, value);
		if (validated !== void 0) values[name] = validated;
	}
	return values;
}
/** 既定値を検証し、保存に使う値にして返す。スキーマに合わない場合は例外を投げる */
function validateDefault(field, value) {
	if (value === null) {
		if (!field.nullable) throw new RangeError(`default value is null for a non-nullable column: column=${field.name}`);
		return;
	}
	return validate(field, value);
}
/**
* Ake が予約しているカラム名
*
* Ake は保存したデータの一部を内部の情報から復元するため、同名のカラムがあると
* ユーザーの値と衝突する。SQL の識別子は大文字小文字を区別しないため、小文字に
* 正規化して比較する。
*/
const RESERVED_COLUMN_NAMES = /* @__PURE__ */ new Set([
	"partition_ms",
	"partition_start_ms",
	"_ake_partition_start_ms"
]);
/** NULL を許容するカラムのデータ型の末尾に付ける記号 */
const NULLABLE_SUFFIX$1 = "?";
/** 32 bit 符号付き整数の最小値 */
const INT32_MIN = -0x80000000;
/** 32 bit 符号付き整数の最大値 */
const INT32_MAX = 0x7fffffff;
/** 64 bit 符号付き整数のビット数 */
const INT64_BITS = 64;
/** 値のデータ型として使える文字列の一覧 */
const VALUE_TYPES = /* @__PURE__ */ new Set([
	"boolean",
	"int32",
	"int64",
	"float32",
	"float64",
	"binary",
	"string"
]);
/** 値が、値のデータ型を表す文字列かどうかを判定する */
function isValueType(value) {
	return typeof value === "string" && VALUE_TYPES.has(value);
}
/** エラーメッセージに載せるために、値の種類を短い文字列にする */
function describe(value) {
	if (value === null) return "null";
	if (value instanceof Uint8Array) return "Uint8Array";
	if (Array.isArray(value)) return "Array";
	if (typeof value === "object") return value.constructor.name;
	return typeof value;
}
/**
* テーブル名・ディレクトリ名として使える名前かどうかを検証する
*
* どのストレージでもそのままファイル名として使えるように、
* 1 文字以上 64 文字以下の ASCII 英数字・`_`・`-` だけを許可する。
*/
function validateName(kind, name) {
	if (typeof name !== "string" || !NAME_PATTERN.test(name)) throw new RangeError(`invalid ${kind}: expected 1 to 64 characters of [A-Za-z0-9_-], actual=${JSON.stringify(name)}`);
}
/** スキーマを検証し、カラムの並びにする */
function fieldsOf(schema) {
	const fields = [];
	for (const [name, columnType] of Object.entries(schema)) {
		if (name === "") throw new RangeError("invalid column name: expected a non-empty string, actual=''");
		if (RESERVED_COLUMN_NAMES.has(name.toLowerCase())) throw new RangeError(`invalid column name: name is reserved by Ake: column=${JSON.stringify(name)}`);
		const text = columnType;
		const nullable = typeof text === "string" && text.endsWith(NULLABLE_SUFFIX$1);
		const type = nullable ? text.slice(0, -1) : text;
		if (!isValueType(type)) throw new TypeError(`invalid column type: column=${name}, expected one of ${[...VALUE_TYPES].join("|")} with an optional "?" suffix, actual=${JSON.stringify(columnType)}`);
		fields.push({
			name,
			type,
			nullable
		});
	}
	if (fields.length === 0) throw new RangeError("invalid schema: expected at least one column, actual=0");
	return fields;
}
/** 値がカラムのデータ型に合わないことを表すエラーを作る */
function typeMismatch(field, expected, value) {
	return /* @__PURE__ */ new TypeError(`invalid value: column=${field.name}, type=${field.type}, expected ${expected}, actual=${describe(value)}`);
}
/**
* 値がカラムのデータ型に合うことを確かめ、保持する形にして返す
*
* NULL を許容するカラムでは、null と undefined を NULL として扱い undefined を返す。
*/
function validate(field, value) {
	if (field.nullable && (value === null || value === void 0)) return;
	switch (field.type) {
		case "boolean":
			if (typeof value !== "boolean") throw typeMismatch(field, "boolean", value);
			return value;
		case "int32":
			if (typeof value !== "number" || !Number.isInteger(value)) throw typeMismatch(field, "an integer number", value);
			if (value < INT32_MIN || value > INT32_MAX) throw new RangeError(`value out of range: column=${field.name}, expected ${INT32_MIN} to ${INT32_MAX}, actual=${value}`);
			return value;
		case "int64":
			if (typeof value !== "bigint") throw typeMismatch(field, "bigint", value);
			if (BigInt.asIntN(INT64_BITS, value) !== value) throw new RangeError(`value out of range: column=${field.name}, expected a 64 bit signed integer, actual=${value}`);
			return value;
		case "float32":
		case "float64":
			if (typeof value !== "number") throw typeMismatch(field, "number", value);
			return value;
		case "binary":
			if (!(value instanceof Uint8Array)) throw typeMismatch(field, "Uint8Array", value);
			return new Uint8Array(value);
		case "string":
			if (typeof value !== "string") throw typeMismatch(field, "string", value);
			return value;
	}
}
/**
* 値の並びと有効フラグを、ワーカーへ送るカラム 1 つ分のデータにまとめる
*
* 有効フラグが不要な場合は省略する。エンジンは省略を全行有効として扱う。
*/
function withValidity(column, validity) {
	if (validity === void 0) return column;
	return {
		...column,
		validity
	};
}
/**
* 検証済みの値の並びを、ワーカーへ送るカラム 1 つ分のデータにする
*
* NULL の行には、内容が保存されない仮の値 (0 や空文字列) を入れる。
* NULL を許容するカラムでは、値と同じ添字ループで有効フラグを書く。NULL の行が
* 1 つもない場合は有効フラグを省略する (エンジンは省略を全行有効として扱う)。
* `Array.from` のコールバック呼び出しとイテレータの生成を避けるため、データ型ごとに
* 添字ループ 1 回で、値と有効フラグを作る。
*/
function columnOf(field, values) {
	const { length } = values;
	const validity = field.nullable ? new Uint8Array(length) : void 0;
	let hasNull = false;
	switch (field.type) {
		case "boolean": {
			const packed = new Uint8Array(length);
			for (let index = 0; index < length; index += 1) {
				const value = values[index];
				if (value === true) packed[index] = 1;
				if (validity !== void 0) {
					if (value === void 0) hasNull = true;
					else validity[index] = 1;
				}
			}
			return withValidity({
				type: "boolean",
				values: packed
			}, hasNull ? validity : void 0);
		}
		case "int32": {
			const packed = new Int32Array(length);
			for (let index = 0; index < length; index += 1) {
				const value = values[index];
				if (typeof value === "number") packed[index] = value;
				if (validity !== void 0) {
					if (value === void 0) hasNull = true;
					else validity[index] = 1;
				}
			}
			return withValidity({
				type: "int32",
				values: packed
			}, hasNull ? validity : void 0);
		}
		case "int64": {
			const packed = new BigInt64Array(length);
			for (let index = 0; index < length; index += 1) {
				const value = values[index];
				if (typeof value === "bigint") packed[index] = value;
				if (validity !== void 0) {
					if (value === void 0) hasNull = true;
					else validity[index] = 1;
				}
			}
			return withValidity({
				type: "int64",
				values: packed
			}, hasNull ? validity : void 0);
		}
		case "float32": {
			const packed = new Float32Array(length);
			for (let index = 0; index < length; index += 1) {
				const value = values[index];
				if (typeof value === "number") packed[index] = value;
				if (validity !== void 0) {
					if (value === void 0) hasNull = true;
					else validity[index] = 1;
				}
			}
			return withValidity({
				type: "float32",
				values: packed
			}, hasNull ? validity : void 0);
		}
		case "float64": {
			const packed = new Float64Array(length);
			for (let index = 0; index < length; index += 1) {
				const value = values[index];
				if (typeof value === "number") packed[index] = value;
				if (validity !== void 0) {
					if (value === void 0) hasNull = true;
					else validity[index] = 1;
				}
			}
			return withValidity({
				type: "float64",
				values: packed
			}, hasNull ? validity : void 0);
		}
		case "binary": {
			const packed = [];
			for (let index = 0; index < length; index += 1) {
				const value = values[index];
				if (value instanceof Uint8Array) packed.push(value);
				else packed.push(/* @__PURE__ */ new Uint8Array());
				if (validity !== void 0) {
					if (value === void 0) hasNull = true;
					else validity[index] = 1;
				}
			}
			return withValidity({
				type: "binary",
				values: packed
			}, hasNull ? validity : void 0);
		}
		case "string": {
			const packed = [];
			for (let index = 0; index < length; index += 1) {
				const value = values[index];
				packed.push(typeof value === "string" ? value : "");
				if (validity !== void 0) {
					if (value === void 0) hasNull = true;
					else validity[index] = 1;
				}
			}
			return withValidity({
				type: "string",
				values: packed
			}, hasNull ? validity : void 0);
		}
	}
}
/**
* 行を溜めて、カラム単位のデータへまとめるバッファ
*
* 行を追加するたびにワーカーへ送ると 1 行ごとにメッセージが発生してしまうため、
* ここで溜めてからまとめて送る。
*/
var RowBuffer = class {
	#fields;
	/** カラム名から、カラムの並びの中での添字への対応 */
	#indices;
	/** NULL を許容しないカラム */
	#required;
	/** 値を省略したときに使う既定値。キーはカラムの名前である */
	#defaults;
	/** 1 行分の検証済みの値を書き込む作業領域。行ごとに配列を作らずに使い回す */
	#scratch;
	/** カラムごとの、検証済みの値の並び */
	#columns;
	#rowCount = 0;
	constructor(fields, defaults = /* @__PURE__ */ new Map()) {
		this.#fields = fields;
		this.#defaults = defaults;
		const indices = /* @__PURE__ */ new Map();
		const required = [];
		const columns = [];
		const scratch = [];
		for (const [index, field] of fields.entries()) {
			indices.set(field.name, index);
			if (!field.nullable) required.push({
				index,
				field
			});
			columns.push([]);
			scratch.push(void 0);
		}
		this.#indices = indices;
		this.#required = required;
		this.#columns = columns;
		this.#scratch = scratch;
	}
	/** 溜まっている行数 */
	get rowCount() {
		return this.#rowCount;
	}
	/**
	* 行を 1 つ追加する
	*
	* 値がスキーマに合わない場合は例外を投げ、その行は一切追加しない。
	* 行はプレーンオブジェクトとし、自身の列挙可能なプロパティだけを読む。プロトタイプ上の
	* プロパティと、列挙できないプロパティは読まない。スキーマにないプロパティは無視する。
	* 値の検証はカラムの並び順ではなく、プロパティのキーの順に行う。その後に、スキーマの
	* 並び順で、足りない NULL を許容しないカラムを検証する。
	*
	* NULL を許容するカラムは、null または undefined を渡すか、プロパティごと省略すると
	* NULL になる。NULL を許容しないカラムを省略した場合は例外を投げる。
	*/
	append(row) {
		const fields = this.#fields;
		const indices = this.#indices;
		const required = this.#required;
		const scratch = this.#scratch;
		scratch.fill(void 0);
		const names = Object.keys(row);
		for (let position = 0; position < names.length; position += 1) {
			const name = names[position];
			if (name === void 0) break;
			const index = indices.get(name);
			if (index !== void 0) {
				const field = fields[index];
				if (field !== void 0) {
					const value = row[name];
					if (!field.nullable || value !== null && value !== void 0) scratch[index] = validate(field, value);
				}
			}
		}
		for (let position = 0; position < required.length; position += 1) {
			const entry = required[position];
			if (entry !== void 0 && scratch[entry.index] === void 0) {
				const fallback = this.#defaults.get(entry.field.name);
				if (fallback === void 0) validate(entry.field, void 0);
				else scratch[entry.index] = fallback;
			}
		}
		const columns = this.#columns;
		for (let index = 0; index < columns.length; index += 1) {
			const column = columns[index];
			if (column !== void 0) column.push(scratch[index]);
		}
		this.#rowCount += 1;
	}
	/** 溜まっている行をカラム単位のデータとして取り出し、バッファを空にする */
	take() {
		const columns = this.#fields.map((field, index) => columnOf(field, this.#columns[index] ?? []));
		this.#columns = this.#fields.map(() => []);
		this.#rowCount = 0;
		this.#scratch.fill(void 0);
		return columns;
	}
};
/** バッチのカラム 1 つ分を検証し、ワーカーへ送る形 (呼び出し側の配列のコピー) にする */
function columnFromValues(field, values) {
	if (Array.isArray(values)) return columnOf(field, values.map((value) => validate(field, value)));
	switch (field.type) {
		case "int32":
			if (!(values instanceof Int32Array)) throw typeMismatch(field, "Int32Array", values);
			return {
				type: "int32",
				values: new Int32Array(values)
			};
		case "int64":
			if (!(values instanceof BigInt64Array)) throw typeMismatch(field, "BigInt64Array", values);
			return {
				type: "int64",
				values: new BigInt64Array(values)
			};
		case "float32":
			if (!(values instanceof Float32Array)) throw typeMismatch(field, "Float32Array", values);
			return {
				type: "float32",
				values: new Float32Array(values)
			};
		case "float64":
			if (!(values instanceof Float64Array)) throw typeMismatch(field, "Float64Array", values);
			return {
				type: "float64",
				values: new Float64Array(values)
			};
		case "boolean":
		case "binary":
		case "string": throw typeMismatch(field, `an array of ${field.type}`, values);
	}
}
/**
* バッチを検証し、カラム単位のデータにする
*
* 行数が揃っていない場合や、値の並びがスキーマに合わない場合は例外を投げる。
*/
function columnsFromBatch(fields, batch, defaults = /* @__PURE__ */ new Map()) {
	let rowCount = 0;
	for (const field of fields) {
		const values = batch[field.name];
		if (typeof values === "object" && values !== null) {
			const length = Reflect.get(values, "length");
			if (typeof length === "number") {
				rowCount = length;
				break;
			}
		}
	}
	const columns = fields.map((field) => {
		const values = batch[field.name];
		if (values !== void 0) return columnFromValues(field, values);
		const fallback = defaults.get(field.name);
		if (fallback !== void 0) return columnOf(field, Array.from({ length: rowCount }, () => fallback));
		if (!field.nullable) validate(field, void 0);
		return columnOf(field, Array.from({ length: rowCount }));
	});
	for (const [index, column] of columns.entries()) if (column.values.length !== rowCount) throw new RangeError(`row count mismatch: column=${fields[index]?.name}, expected=${rowCount}, actual=${column.values.length}`);
	return {
		rowCount,
		columns
	};
}
/** カラム単位のデータのうち、ワーカーへ所有権ごと渡せるバッファを集める */
function transferablesOf(columns) {
	const buffers = [];
	for (const column of columns) {
		if (column.type === "binary") for (const value of column.values) buffers.push(value.buffer);
		else if (column.type !== "string") buffers.push(column.values.buffer);
		if (column.validity !== void 0) buffers.push(column.validity.buffer);
	}
	return buffers;
}
// src/json.ts
/** NULL を許容するカラムのデータ型の末尾に付ける記号 */
const NULLABLE_SUFFIX = "?";
/** 値のデータ型として使える文字列の一覧 */
const JSON_VALUE_TYPES = /* @__PURE__ */ new Set([
	"boolean",
	"int64",
	"float64",
	"string",
	"timestampRfc3339",
	"timestampUnixSeconds",
	"timestampUnixMilliseconds"
]);
/** 値が、値のデータ型を表す文字列かどうかを判定する */
function isJsonValueType(value) {
	return typeof value === "string" && JSON_VALUE_TYPES.has(value);
}
/**
* テーブルの定義を検証し、型付きのカラムの並びにする
*
* カラム名が空である、VARIANT のカラムと同じ名前である、キーが文字列ではない、
* データ型が正しくない場合は例外を投げる。
*/
function jsonColumnsOf(schema) {
	const payload = schema.payload;
	if (typeof payload !== "string" || payload === "") throw new RangeError(`invalid payload column name: expected a non-empty string, actual=${JSON.stringify(payload)}`);
	if (RESERVED_COLUMN_NAMES.has(payload.toLowerCase())) throw new RangeError(`invalid payload column name: name is reserved by Ake: column=${JSON.stringify(payload)}`);
	const columns = [];
	for (const [name, column] of Object.entries(schema.columns)) {
		if (name === "") throw new RangeError("invalid column name: expected a non-empty string, actual=''");
		if (name === payload) throw new RangeError(`invalid column name: expected a name other than the payload column, actual=${JSON.stringify(name)}`);
		if (RESERVED_COLUMN_NAMES.has(name.toLowerCase())) throw new RangeError(`invalid column name: name is reserved by Ake: column=${JSON.stringify(name)}`);
		const key = column.key;
		if (typeof key !== "string") throw new TypeError(`invalid json key: column=${name}, expected a string, actual=${typeof key}`);
		const text = column.type;
		const nullable = typeof text === "string" && text.endsWith(NULLABLE_SUFFIX);
		const type = nullable ? text.slice(0, -1) : text;
		if (!isJsonValueType(type)) throw new TypeError(`invalid column type: column=${name}, expected one of ${[...JSON_VALUE_TYPES].join("|")} with an optional "?" suffix, actual=${JSON.stringify(text)}`);
		columns.push({
			name,
			key,
			type,
			nullable
		});
	}
	return columns;
}
/**
* Shredding するキーを検証して返す
*
* 指定がなければ空の並びを返す。キーが文字列ではない、同じキーを 2 つ以上指定した、
* 型付きのカラムにないキーを指定した、時刻のカラムのキーを指定した場合は例外を投げる。
*/
function jsonShreddedKeysOf(schema, columns) {
	const keys = schema.shredded;
	if (keys === void 0) return [];
	if (!Array.isArray(keys)) throw new TypeError(`invalid shredded keys: expected an array of strings, actual=${typeof keys}`);
	const shredded = [];
	for (const [index, key] of keys.entries()) {
		if (typeof key !== "string") throw new TypeError(`invalid shredded key: expected a string, index=${index}, actual=${typeof key}`);
		if (shredded.includes(key)) throw new RangeError(`invalid shredded key: key is duplicated, key=${JSON.stringify(key)}`);
		const column = columns.find((definition) => definition.key === key);
		if (column === void 0) throw new RangeError(`invalid shredded key: key has no typed column, key=${JSON.stringify(key)}`);
		if (column.type.startsWith("timestamp")) throw new RangeError(`invalid shredded key: timestamp columns cannot be shredded, key=${JSON.stringify(key)}`);
		shredded.push(key);
	}
	return shredded;
}
/**
* JSON のテキストを行として取り込むテーブル
*
* `Store.jsonTable()` で取得する。追加した行はコミットするまで永続化されない。
*/
var JsonTable = class {
	/** テーブルの名前 */
	name;
	#send;
	#batchRows;
	#ensureOpen;
	/** まだワーカーへ送っていないテキスト */
	#texts = [];
	/** @internal `Store.jsonTable()` から呼び出す */
	constructor(name, batchRows, send, ensureOpen) {
		this.name = name;
		this.#batchRows = batchRows;
		this.#send = send;
		this.#ensureOpen = ensureOpen;
	}
	/**
	* JSON のテキスト 1 件を、1 行として追加する
	*
	* テキストはいったんメインスレッドに溜め、一定の件数または時間ごとにまとめてワーカーへ送る。
	* JSON としての解釈と、型付きのカラムへ値を写す処理は、ワーカーの中で行う。
	*
	* 行にできないテキストは保存されず、`Store.onDropped` で理由とともに知らされる。
	* JSON として正しくない場合、キーが重複している場合、NULL を許容しないカラムへ写す値が
	* ない場合、値の種類やその表記がカラムのデータ型に合わない場合がこれに当たる。
	* 行にできないテキストがあっても、同じときに追加した他のテキストは保存される。
	*
	* 文字列ではない値を渡した場合は例外を投げる。
	*/
	appendJson(text) {
		this.#ensureOpen();
		const value = text;
		if (typeof value !== "string") throw new TypeError(`invalid json text: expected a string, actual=${typeof value}`);
		this.#texts.push(value);
		if (this.#texts.length >= this.#batchRows()) this.flush();
	}
	/**
	* メインスレッドに溜まっているテキストをワーカーへ送る
	*
	* コミットの前には自動で呼ばれるため、通常は呼び出す必要はない。
	*/
	flush() {
		this.#ensureOpen();
		if (this.#texts.length === 0) return;
		const texts = this.#texts;
		this.#texts = [];
		this.#send(this.name, texts);
	}
};
// src/wasm/ake_wasm_bg.wasm?url
var ake_wasm_bg_default = new URL("ake_wasm_bg.wasm", import.meta.url).href;
// src/iceberg/catalog.ts
/** 数値の map を、IndexedDB に保存できるオブジェクトにする */
function longMapToRecord(map) {
	if (map === void 0 || map.size === 0) return;
	const record = {};
	for (const [key, value] of map) record[String(key)] = value.toString();
	return record;
}
/** バイト列の map を、IndexedDB に保存できるオブジェクトにする */
function bytesMapToRecord(map) {
	if (map === void 0 || map.size === 0) return;
	const record = {};
	for (const [key, value] of map) record[String(key)] = hexOfBytes(value);
	return record;
}
/** バイト列を 16 進数にする */
function hexOfBytes(bytes) {
	let text = "";
	for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
	return text;
}
/** 16 進数をバイト列にする */
function bytesOfHex(text) {
	const bytes = new Uint8Array(text.length / 2);
	for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
	return bytes;
}
/** 統計情報を、IndexedDB に保存する形へ変換する */
function toCatalogStatistics(statistics) {
	const columnSizes = longMapToRecord(statistics.columnSizes);
	const valueCounts = longMapToRecord(statistics.valueCounts);
	const nullValueCounts = longMapToRecord(statistics.nullValueCounts);
	const lowerBounds = bytesMapToRecord(statistics.lowerBounds);
	const upperBounds = bytesMapToRecord(statistics.upperBounds);
	return {
		...columnSizes === void 0 ? {} : { columnSizes },
		...valueCounts === void 0 ? {} : { valueCounts },
		...nullValueCounts === void 0 ? {} : { nullValueCounts },
		...lowerBounds === void 0 ? {} : { lowerBounds },
		...upperBounds === void 0 ? {} : { upperBounds }
	};
}
/** IndexedDB に保存した統計情報を、manifest に書く形へ戻す */
function fromCatalogStatistics(statistics) {
	return {
		columnSizes: longRecordToMap(statistics.columnSizes),
		valueCounts: longRecordToMap(statistics.valueCounts),
		nullValueCounts: longRecordToMap(statistics.nullValueCounts),
		lowerBounds: bytesRecordToMap(statistics.lowerBounds),
		upperBounds: bytesRecordToMap(statistics.upperBounds)
	};
}
/** 数値の map を戻す */
function longRecordToMap(record) {
	const map = /* @__PURE__ */ new Map();
	for (const [key, value] of Object.entries(record ?? {})) map.set(Number(key), BigInt(value));
	return map;
}
/** バイト列の map を戻す */
function bytesRecordToMap(record) {
	const map = /* @__PURE__ */ new Map();
	for (const [key, value] of Object.entries(record ?? {})) map.set(Number(key), bytesOfHex(value));
	return map;
}
/** メタデータの JSON を復号する */
const metadataDecoder = new TextDecoder();
/**
* カタログのレコードから、メタデータを最後に更新した時刻を返す
*
* Iceberg の表記は `last-updated-ms` であり、そのスナップショットを公開した時刻である。
*/
function lastUpdatedMsOf(record) {
	const parsed = JSON.parse(metadataDecoder.decode(record.metadataBytes));
	if (typeof parsed !== "object" || parsed === null) throw new Error(`iceberg metadata is not an object: table=${record.table}, version=${record.version}`);
	const value = Reflect.get(parsed, "last-updated-ms");
	if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new TypeError(`iceberg metadata has no last-updated-ms: table=${record.table}, version=${record.version}`);
	return value;
}
/** 次の版へ引き継ぐ、manifest のパスごとの内容を集める */
function manifestBytesOf(table) {
	const candidates = {
		...table.previousManifestBytes,
		[table.manifestPath]: table.manifestBytes
	};
	if (table.deleteManifestPath !== void 0 && table.deleteManifestBytes !== void 0) candidates[table.deleteManifestPath] = table.deleteManifestBytes;
	const bytes = {};
	for (const path of table.manifestPaths) {
		const data = candidates[path];
		if (data === void 0) throw new Error(`manifest bytes are missing: path=${path}`);
		bytes[path] = data;
	}
	return bytes;
}
function toIcebergCatalogRecord(table) {
	return {
		table: table.tablePath.split("/").at(-1) ?? "",
		version: table.version,
		tablePath: table.tablePath,
		metadataPath: table.metadataPath,
		manifestListPath: table.manifestListPath,
		manifestPath: table.manifestPath,
		metadataBytes: table.metadataBytes,
		manifestListBytes: table.manifestListBytes,
		manifestBytes: table.manifestBytes,
		manifestsJson: table.manifestEntriesJson,
		manifestBytesByPath: manifestBytesOf(table),
		...table.deleteManifestPath === void 0 ? {} : { deleteManifestPath: table.deleteManifestPath },
		...table.deleteManifestBytes === void 0 ? {} : { deleteManifestBytes: table.deleteManifestBytes },
		...table.deleteFiles === void 0 ? {} : { deleteFiles: table.deleteFiles.map(({ newlyAdded: _newlyAdded, ...file }) => file) },
		dataFiles: table.dataFiles.map((file) => ({
			path: file.path,
			relativePath: file.relativePath,
			sizeInBytes: file.sizeInBytes.toString(),
			recordCount: file.recordCount.toString(),
			firstRowId: file.firstRowId.toString(),
			partitionStartMs: file.partitionStartMs,
			partitionMs: file.partitionMs,
			...file.statistics === void 0 ? {} : { statistics: toCatalogStatistics(file.statistics) },
			splitOffsets: file.splitOffsets,
			addedSnapshotId: file.addedSnapshotId,
			dataSequenceNumber: file.dataSequenceNumber
		}))
	};
}
/** カタログのレコードに、スナップショットの識別子を付ける */
function toStoredRecord(record) {
	return {
		...record,
		id: `${record.table}@${record.version}`
	};
}
/** IndexedDB のトランザクションの完了を待つ */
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
/** IndexedDB のリクエストの結果を待つ */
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
/**
* IndexedDB のデータベースを開く
*
* ほかのタブが古い接続を閉じるまで待ち続けると、どちらのタブも進めなくなる。
* 更新が妨げられている場合は、待たずにエラーにする。
*/
function openDatabase(request, name) {
	const { promise, resolve, reject } = Promise.withResolvers();
	let settled = false;
	request.addEventListener("success", () => {
		const database = request.result;
		if (settled) {
			database.close();
			return;
		}
		settled = true;
		resolve(database);
	}, { once: true });
	request.addEventListener("error", () => {
		settled = true;
		reject(request.error ?? /* @__PURE__ */ new Error(`indexeddb open failed: name=${name}`));
	}, { once: true });
	request.addEventListener("blocked", () => {
		settled = true;
		reject(/* @__PURE__ */ new Error(`indexeddb open is blocked by another connection: name=${name}`));
	}, { once: true });
	return promise;
}
/** IndexedDB から読んだ値が、カタログのレコードかどうかを判定する */
function isCatalogRecord(value) {
	if (typeof value !== "object" || value === null) return false;
	const table = Reflect.get(value, "table");
	const version = Reflect.get(value, "version");
	const metadataBytes = Reflect.get(value, "metadataBytes");
	const dataFiles = Reflect.get(value, "dataFiles");
	return typeof table === "string" && typeof version === "number" && metadataBytes instanceof Uint8Array && Array.isArray(dataFiles);
}
/** IndexedDB を使うカタログ */
var IcebergCatalog = class IcebergCatalog {
	#database;
	constructor(database) {
		this.#database = database;
	}
	/** カタログの IndexedDB データベースを削除する */
	static delete(name) {
		const { promise, resolve, reject } = Promise.withResolvers();
		const request = indexedDB.deleteDatabase(name);
		request.addEventListener("success", () => {
			resolve();
		}, { once: true });
		request.addEventListener("error", () => {
			reject(request.error ?? /* @__PURE__ */ new Error("indexeddb delete failed"));
		}, { once: true });
		request.addEventListener("blocked", () => {
			reject(/* @__PURE__ */ new Error("indexeddb delete is blocked by an open connection"));
		}, { once: true });
		return promise;
	}
	/**
	* カタログを開く
	*
	* はじめて開くときは、テーブルを保存するオブジェクトストアを作る。
	*/
	static async open(name) {
		const request = indexedDB.open(name, 4);
		request.addEventListener("upgradeneeded", () => {
			const database = request.result;
			if (!database.objectStoreNames.contains("tables")) database.createObjectStore("tables", { keyPath: "table" });
			if (database.objectStoreNames.contains("snapshots")) {
				const store = request.transaction?.objectStore("snapshots");
				if (store !== void 0 && !store.indexNames.contains("table")) store.createIndex("table", "table");
			} else database.createObjectStore("snapshots", { keyPath: "id" }).createIndex("table", "table");
			if (!database.objectStoreNames.contains("retired-files")) database.createObjectStore("retired-files");
			if (!database.objectStoreNames.contains("configuration")) database.createObjectStore("configuration");
		}, { once: true });
		const database = await openDatabase(request, name);
		database.addEventListener("versionchange", () => {
			database.close();
		});
		return new IcebergCatalog(database);
	}
	/** カタログを 1 つの OPFS ディレクトリに結び付ける */
	async bindDirectory(directory) {
		for (const table of await this.listTables()) {
			const record = await this.load(table);
			if (record !== void 0 && record.tablePath !== `opfs://${directory}/tables/${table}`) throw new Error(`iceberg catalog table belongs to a different directory: location=${record.tablePath}`);
		}
		const transaction = this.#database.transaction("configuration", "readwrite", { durability: "strict" });
		const done = transactionDone(transaction);
		const configuration = transaction.objectStore("configuration");
		const key = "directory";
		let actual;
		const request = configuration.get(key);
		request.addEventListener("success", () => {
			actual = request.result;
			if (actual === void 0) configuration.put(directory, key);
		}, { once: true });
		await done;
		if (actual !== void 0 && actual !== directory) throw new Error(`iceberg catalog belongs to a different directory: expected=${directory}, actual=${JSON.stringify(actual)}`);
	}
	/**
	* テーブルのスナップショットを公開する
	*
	* durability を strict にして、永続化を優先する。ただし、これはブラウザへのヒントで
	* あり、物理的な障害に対する絶対的な保証ではない。
	*/
	async publish(record) {
		await this.publishMany([record]);
	}
	/**
	* 複数のテーブルのスナップショットを、1 つのトランザクションでまとめて公開する
	*
	* 複数テーブルの公開を原子的にしたい場合に使う。
	*/
	async publishMany(records) {
		await this.publishMaintenance(records, /* @__PURE__ */ new Map(), /* @__PURE__ */ new Set());
	}
	/** 新しい版の公開、過去版の期限切れ、削除待ちへの追加をまとめて確定する */
	async publishMaintenance(records, expiredVersions, retiredPaths) {
		const transaction = this.#database.transaction([
			"tables",
			"snapshots",
			"retired-files"
		], "readwrite", { durability: "strict" });
		const currentStore = transaction.objectStore("tables");
		const snapshotStore = transaction.objectStore("snapshots");
		const retiredStore = transaction.objectStore("retired-files");
		for (const [table, versions] of expiredVersions) for (const version of versions) snapshotStore.delete(`${table}@${version}`);
		for (const record of records) {
			const stored = toStoredRecord(record);
			currentStore.put(stored);
			snapshotStore.put(stored);
		}
		for (const path of retiredPaths) retiredStore.put(path, path);
		await transactionDone(transaction);
	}
	/** OPFS からまだ削除できていないパスを返す */
	async retiredFiles() {
		const transaction = this.#database.transaction("retired-files", "readonly");
		const keys = await requestResult(transaction.objectStore("retired-files").getAllKeys());
		await transactionDone(transaction);
		return keys.filter((key) => typeof key === "string");
	}
	/** OPFS で削除を確認できたパスを再試行の対象から外す */
	async forgetRetiredFiles(paths) {
		if (paths.length === 0) return;
		const transaction = this.#database.transaction("retired-files", "readwrite", { durability: "strict" });
		const retiredStore = transaction.objectStore("retired-files");
		for (const path of paths) retiredStore.delete(path);
		await transactionDone(transaction);
	}
	/** テーブルの現在のスナップショットを読む */
	async load(table) {
		const transaction = this.#database.transaction("tables", "readonly");
		const record = await requestResult(transaction.objectStore("tables").get(table));
		await transactionDone(transaction);
		if (record === void 0) return;
		if (!isCatalogRecord(record)) throw new Error("indexeddb record is not an iceberg catalog record");
		return record;
	}
	/** カタログにあるテーブルの名前をすべて返す */
	async listTables() {
		const transaction = this.#database.transaction("tables", "readonly");
		const keys = await requestResult(transaction.objectStore("tables").getAllKeys());
		await transactionDone(transaction);
		const tables = [];
		if (Array.isArray(keys)) {
			for (const key of keys) if (typeof key === "string") tables.push(key);
		}
		return tables;
	}
	/** 指定したバージョンのスナップショットを読む */
	async loadVersion(table, version) {
		const transaction = this.#database.transaction("snapshots", "readonly");
		const record = await requestResult(transaction.objectStore("snapshots").get(`${table}@${version}`));
		await transactionDone(transaction);
		if (record === void 0) return;
		if (!isCatalogRecord(record)) throw new Error("indexeddb record is not an iceberg catalog record");
		return record;
	}
	/** テーブルのすべてのバージョンのスナップショットを、バージョンの昇順で返す */
	async listVersions(table) {
		const transaction = this.#database.transaction("snapshots", "readonly");
		const records = await requestResult(transaction.objectStore("snapshots").index("table").getAll(table));
		await transactionDone(transaction);
		if (!Array.isArray(records)) throw new TypeError("indexeddb records are not an array");
		const versions = [];
		for (const record of records) {
			if (!isCatalogRecord(record)) throw new Error("indexeddb record is not an iceberg catalog record");
			versions.push(record);
		}
		return versions.toSorted((left, right) => left.version - right.version);
	}
	/** カタログを閉じる */
	close() {
		this.#database.close();
	}
};
Object.freeze({
	/**
	* ストアにあるすべてのファイルの列挙。
	*/
	List: 0,
	"0": "List",
	/**
	* 空のファイルの作成。
	*/
	Create: 1,
	"1": "Create",
	/**
	* ファイルへの書き込み。
	*/
	Write: 2,
	"2": "Write",
	/**
	* ストレージへの同期。
	*/
	Sync: 3,
	"3": "Sync",
	/**
	* 名前の変更。
	*/
	Rename: 4,
	"4": "Rename",
	/**
	* ファイルの削除。
	*/
	Delete: 5,
	"5": "Delete",
	/**
	* ファイルの全体の読み込み。
	*/
	Read: 6,
	"6": "Read",
	/**
	* ディレクトリの再帰的な削除。
	*/
	DeleteDirectory: 7,
	"7": "DeleteDirectory"
});
Object.freeze({
	/**
	* 追加した。
	*/
	Appended: 0,
	"0": "Appended",
	/**
	* 完了していない書き込みが多すぎるため、追加を拒否した。
	*/
	Backpressure: 1,
	"1": "Backpressure"
});
/**
* カラムのデータ型。
* @enum {0 | 1 | 2 | 3 | 4 | 5 | 6}
*/
const ColumnType = Object.freeze({
	/**
	* 真偽値。
	*/
	Boolean: 0,
	"0": "Boolean",
	/**
	* 符号付き 32 bit 整数。
	*/
	Int32: 1,
	"1": "Int32",
	/**
	* 符号付き 64 bit 整数。
	*/
	Int64: 2,
	"2": "Int64",
	/**
	* 32 bit 浮動小数点数。
	*/
	Float32: 3,
	"3": "Float32",
	/**
	* 64 bit 浮動小数点数。
	*/
	Float64: 4,
	"4": "Float64",
	/**
	* 任意のバイト列。
	*/
	Binary: 5,
	"5": "Binary",
	/**
	* UTF-8 文字列。
	*/
	String: 6,
	"6": "String"
});
/**
* ページの圧縮方式。
* @enum {0 | 1}
*/
const CompressionCodec = Object.freeze({
	/**
	* 圧縮しない。
	*/
	Uncompressed: 0,
	"0": "Uncompressed",
	/**
	* Zstandard で圧縮する。
	*/
	Zstd: 1,
	"1": "Zstd"
});
/**
* エンジンと、JavaScript とのやり取りに使う作業領域をまとめたもの。
*
* JavaScript 側にはクラスとして公開される。使い終えたら `free()` で破棄する。
*/
var Engine = class {
	__destroy_into_raw() {
		const ptr = this.__wbg_ptr;
		this.__wbg_ptr = 0;
		EngineFinalization.unregister(this);
		return ptr;
	}
	free() {
		const ptr = this.__destroy_into_raw();
		wasm.__wbg_engine_free(ptr, 0);
	}
	/**
	* 取り出した書き込みの、ファイル先頭からの絶対オフセットを返す。
	*
	* 書き込み以外の操作では 0 を返す。
	* @returns {bigint}
	*/
	actionOffset() {
		const ret = wasm.engine_actionOffset(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 取り出した操作の ID を返す。操作がない場合は 0 を返す。
	* @returns {bigint}
	*/
	actionOperation() {
		const ret = wasm.engine_actionOperation(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 取り出した操作の対象のパスを返す。
	*
	* 名前の変更では変更前のパスを返す。パスを持たない操作では空文字列を返す。
	* @returns {string}
	*/
	actionPath() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_actionPath(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 取り出した名前の変更の、変更後のパスを返す。
	*
	* 名前の変更以外の操作では空文字列を返す。
	* @returns {string}
	*/
	actionRenameTarget() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_actionRenameTarget(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 組み立てたスキーマで、テーブルのスキーマを末尾に広げる。
	*
	* 成功しても失敗しても、組み立て中のスキーマは空になる。
	* @param {number} table
	*/
	alterTable(table) {
		const ret = wasm.engine_alterTable(this.__wbg_ptr, table);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* JSON のテキストを 1 件 1 行として、テーブルに追加する。
	*
	* - `table`: [`Engine::create_json_table`] で作ったテーブルの ID
	* - `data`: すべてのテキストを順に連結した UTF-8 のバイト列
	* - `lengths`: テキストごとの長さ (バイト) の並び
	* - `monotonic_ms`: 起動時と同じ時計で取得した単調時刻
	*
	* 行にできなかったテキストは取り込まず、残りのテキストだけを追加する。
	* 取り込まなかったテキストは、[`Engine::json_rejected_count`] などで読み出せる。
	* その内容は、次にこの関数を呼び出すまで保持する。
	*
	* 完了していない書き込みが多すぎて拒否した場合は、失敗ではなく
	* [`AppendOutcome::Backpressure`] を返す。このとき、行にできたテキストも追加されていない。
	*
	* JSON を取り込むテーブルではない場合、または長さの合計が `data` の長さと一致しない
	* 場合は失敗する。
	* @param {number} table
	* @param {Uint8Array | number[]} data
	* @param {Uint32Array | number[]} lengths
	* @param {number} monotonic_ms
	* @returns {AppendOutcome}
	*/
	appendJson(table, data, lengths, monotonic_ms) {
		const val3 = +table;
		const val4 = +monotonic_ms;
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passArray32ToWasm0(lengths, wasm.__wbindgen_malloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 4, 4);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_appendJson(this.__wbg_ptr, val3, ptr0, len0, ptr1, len1, val4);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0];
	}
	/**
	* 起動時と同じ時計の単調時刻で、組み立てたバッチをテーブルに追加する。
	*
	* 成功しても失敗しても、組み立て中のバッチは空になる。
	* 完了していない書き込みが多すぎて拒否した場合は、失敗ではなく
	* [`AppendOutcome::Backpressure`] を返す。
	* @param {number} table
	* @param {number} monotonic_ms
	* @returns {AppendOutcome}
	*/
	append(table, monotonic_ms) {
		const ret = wasm.engine_append(this.__wbg_ptr, table, monotonic_ms);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0];
	}
	/**
	* 組み立て中のバッチに BINARY のカラムを追加する。
	*
	* - `data`: すべての値を順に連結したバイト列
	* - `lengths`: 値ごとの長さ (バイト) の並び
	*
	* 長さの合計が `data` の長さと一致しない場合は失敗する。
	* @param {Uint8Array | number[]} data
	* @param {Uint32Array | number[]} lengths
	*/
	batchAddBinary(data, lengths) {
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passArray32ToWasm0(lengths, wasm.__wbindgen_malloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 4, 4);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_batchAddBinary(this.__wbg_ptr, ptr0, len0, ptr1, len1);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* 組み立て中のバッチに BOOLEAN のカラムを追加する。
	*
	* `values` は 1 値 1 バイトの並びである。0 を false、それ以外を true として扱う。
	* @param {Uint8Array | number[]} values
	*/
	batchAddBoolean(values) {
		const ptr0 = passArray8ToWasm0(values, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_batchAddBoolean(this.__wbg_ptr, ptr0, len0);
	}
	/**
	* 組み立て中のバッチに FLOAT32 のカラムを追加する。
	* @param {Float32Array | number[]} values
	*/
	batchAddFloat32(values) {
		const ptr0 = passArrayF32ToWasm0(values, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_batchAddFloat32(this.__wbg_ptr, ptr0, len0);
	}
	/**
	* 組み立て中のバッチに FLOAT64 のカラムを追加する。
	* @param {Float64Array | number[]} values
	*/
	batchAddFloat64(values) {
		const ptr0 = passArrayF64ToWasm0(values, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_batchAddFloat64(this.__wbg_ptr, ptr0, len0);
	}
	/**
	* 組み立て中のバッチに INT32 のカラムを追加する。
	* @param {Int32Array | number[]} values
	*/
	batchAddInt32(values) {
		const ptr0 = passArray32ToWasm0(values, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_batchAddInt32(this.__wbg_ptr, ptr0, len0);
	}
	/**
	* 組み立て中のバッチに INT64 のカラムを追加する。
	* @param {BigInt64Array | bigint[]} values
	*/
	batchAddInt64(values) {
		const ptr0 = passArray64ToWasm0(values, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_batchAddInt64(this.__wbg_ptr, ptr0, len0);
	}
	/**
	* 組み立て中のバッチに STRING のカラムを追加する。
	*
	* 引数は [`Engine::batch_add_binary`] と同じである。
	* 長さの合計が `data` の長さと一致しない場合、または UTF-8 として正しくない値がある
	* 場合は失敗する。
	* @param {Uint8Array | number[]} data
	* @param {Uint32Array | number[]} lengths
	*/
	batchAddString(data, lengths) {
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passArray32ToWasm0(lengths, wasm.__wbindgen_malloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 4, 4);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_batchAddString(this.__wbg_ptr, ptr0, len0, ptr1, len1);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* 組み立て中のバッチを空にする。
	*/
	batchClear() {
		wasm.engine_batchClear(this.__wbg_ptr);
	}
	/**
	* 組み立て中のバッチに最後に追加したカラムへ、行ごとの有効フラグを設定する。
	*
	* `validity` は 1 行 1 バイトの並びである。0 の行を NULL、それ以外の行を値のある行
	* として扱う。NULL の行に対応する値は、内容を問わず保存されない。
	*
	* カラムを 1 つも追加していない場合、または `validity` の長さがそのカラムの行数と
	* 一致しない場合は失敗する。行数が一致せずに失敗した場合、そのカラムは組み立て中の
	* バッチから取り除かれるため、[`Engine::batch_clear`] でバッチを組み立て直すこと。
	* @param {Uint8Array | number[]} validity
	*/
	batchSetValidity(validity) {
		const ptr0 = passArray8ToWasm0(validity, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.engine_batchSetValidity(this.__wbg_ptr, ptr0, len0);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* コミットを依頼し、その ID を返す。
	*
	* 完了または失敗は通知で知らされる。
	* @returns {bigint}
	*/
	commit() {
		const ret = wasm.engine_commit(this.__wbg_ptr);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return BigInt.asUintN(64, ret[0]);
	}
	/**
	* 小さなセグメントをまとめて書き直すコンパクションを、1 つ始める。
	*
	* 始めた場合は `true` を返す。まとめられるセグメントがない場合と、既にコンパクションが
	* 進行中の場合は `false` を返す。完了または中止は通知で知らされる。
	* @returns {boolean}
	*/
	compact() {
		const ret = wasm.engine_compact(this.__wbg_ptr);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] !== 0;
	}
	/**
	* 組み立てた対応で、JSON のテキストを行として取り込むテーブルを作り、その ID を返す。
	*
	* テーブルのカラムは、型付きのカラムが追加した順に並び、最後に VARIANT のカラムが並ぶ。
	* VARIANT のカラムの名前は `payload` で指定する。
	*
	* 成功しても失敗しても、組み立て中の対応は空になる。
	* @param {string} name
	* @param {string} payload
	* @returns {number}
	*/
	createJsonTable(name, payload) {
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passStringToWasm0(payload, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_createJsonTable(this.__wbg_ptr, ptr0, len0, ptr1, len1);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] >>> 0;
	}
	/**
	* 組み立てたスキーマでテーブルを作り、その ID を返す。
	*
	* 成功しても失敗しても、組み立て中のスキーマは空になる。
	* @param {string} name
	* @returns {number}
	*/
	createTable(name) {
		const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.engine_createTable(this.__wbg_ptr, ptr0, len0);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] >>> 0;
	}
	/**
	* rewrite が残した元のセグメントを、一覧から外して削除を依頼する
	*
	* I/O は行わず、削除の Action を出力する。
	* @param {string[]} paths
	* @returns {number}
	*/
	finalize(paths) {
		const ptr0 = passArrayJsValueToWasm0(paths, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.engine_finalize(this.__wbg_ptr, ptr0, len0);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] >>> 0;
	}
	/**
	* I/O 操作の成功を通知する。
	*
	* ファイルの列挙の成功には [`Engine::listed`] を使うこと。
	* @param {bigint} operation
	*/
	ioCompleted(operation) {
		const ret = wasm.engine_ioCompleted(this.__wbg_ptr, operation);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* I/O 操作の失敗を通知する。
	* @param {bigint} operation
	*/
	ioFailed(operation) {
		const ret = wasm.engine_ioFailed(this.__wbg_ptr, operation);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* コンパクションが進行中かどうかを返す。
	* @returns {boolean}
	*/
	isCompacting() {
		return wasm.engine_isCompacting(this.__wbg_ptr) !== 0;
	}
	/**
	* 組み立て中の対応に、型付きのカラムを 1 つ追加する。
	*
	* - `name`: 写す先のカラム名
	* - `key`: 値を探す、最上位のオブジェクトのキー
	* - `column_type`: データ型
	* - `nullable`: NULL を許容するかどうか
	* @param {string} name
	* @param {string} key
	* @param {JsonColumnType} column_type
	* @param {boolean} nullable
	*/
	jsonMappingAdd(name, key, column_type, nullable) {
		const val3 = +column_type;
		const val4 = +nullable;
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passStringToWasm0(key, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		wasm.engine_jsonMappingAdd(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3, val4);
	}
	/**
	* 組み立て中の、JSON のキーから型付きのカラムへの対応を空にする。
	*
	* Shredding するキーの指定も空にする。
	*/
	jsonMappingClear() {
		wasm.engine_jsonMappingClear(this.__wbg_ptr);
	}
	/**
	* 直近の [`Engine::append_json`] で、行にできなかったテキストの数を返す。
	* @returns {number}
	*/
	jsonRejectedCount() {
		return wasm.engine_jsonRejectedCount(this.__wbg_ptr) >>> 0;
	}
	/**
	* 行にできなかったテキストの、渡した並びの中での位置を返す。
	* 添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {number}
	*/
	jsonRejectedIndex(index) {
		return wasm.engine_jsonRejectedIndex(this.__wbg_ptr, index) >>> 0;
	}
	/**
	* 行にできなかった理由を返す。添字が範囲外の場合は空文字列を返す。
	* @param {number} index
	* @returns {string}
	*/
	jsonRejectedReason(index) {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_jsonRejectedReason(this.__wbg_ptr, index);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 組み立て中の対応に、VARIANT のカラムで Shredding するキーを 1 つ追加する。
	*
	* `key` は [`Engine::json_mapping_add`] で追加した型付きのカラムのキーでなければ
	* ならない。指定したキーの値は、VARIANT のカラムの `typed_value` としても書き、
	* 列指向の表現とカラム統計で読めるようにする。
	* @param {string} key
	*/
	jsonShreddingAdd(key) {
		const ptr0 = passStringToWasm0(key, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_jsonShreddingAdd(this.__wbg_ptr, ptr0, len0);
	}
	/**
	* 組み立て中のファイル列挙の結果にファイルを 1 つ追加する。
	*
	* - `path`: ストアのルートからの相対パス (区切り文字は `/`)
	* - `size`: ファイルサイズ (バイト)
	* @param {string} path
	* @param {number} size
	*/
	listAdd(path, size) {
		const val2 = +size;
		const ptr0 = passStringToWasm0(path, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.engine_listAdd(this.__wbg_ptr, ptr0, len0, val2);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* 組み立て中のファイル列挙の結果を空にする。
	*/
	listClear() {
		wasm.engine_listClear(this.__wbg_ptr);
	}
	/**
	* ファイルの列挙の成功を、組み立てた結果とともに通知する。
	*
	* 成功しても失敗しても、組み立て中の結果は空になる。
	* @param {bigint} operation
	*/
	listed(operation) {
		const ret = wasm.engine_listed(this.__wbg_ptr, operation);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* エンジンを作る。
	*
	* 数値の設定は JavaScript の number (f64) で受け取る。サイズと個数の設定は、範囲外の
	* 値を表現できる範囲へ丸める。負の値と NaN は 0 になる。実時刻と単調時計の値は
	* 0 以上 2^53 - 1 以下とする。パーティションの幅と保持期間には、この範囲内の正の整数を使う。
	*
	* - `row_group_target_bytes`: ローグループを出力する目安のサイズ (バイト)
	* - `row_group_interval_ms`: ローグループを出力する間隔 (ミリ秒)
	* - `segment_max_bytes`: セグメントの最大サイズ (バイト)
	* - `segment_interval_ms`: セグメントをローテーションする間隔 (ミリ秒)
	* - `max_pending_io_bytes`: 完了していない書き込みのバイト数の上限
	* - `compaction_min_segments`: コンパクションを自動で始める、まとめられるセグメントの数。
	*   0 の場合は自動では始めない
	* - `compression`: ページの圧縮方式
	* - `statistics`: ローグループ単位のカラム統計情報を生成するかどうか
	* - `partition_ms`: パーティションの幅を表す正の整数。単位はミリ秒
	* - `initial_wall_ms`: 起動時の実時刻。単位はエポックミリ秒
	* - `initial_monotonic_ms`: 実時刻と同じ時点の単調時刻。単位はミリ秒
	* - `retention_table_names` / `retention_table_ages`: テーブル名と保持期間の対応
	* - `retention_max_age_ms`: ストア全体の既定の保持期間。省略すると既定値なし
	* - `keep_superseded_segments`: 起動時の復旧で、置き換え済みのセグメントを削除せずに
	*   一覧へ残すかどうか。Iceberg のカタログが過去のスナップショットのファイルを参照する
	*   場合は真にする
	* @param {number} row_group_target_bytes
	* @param {number} row_group_interval_ms
	* @param {number} segment_max_bytes
	* @param {number} segment_interval_ms
	* @param {number} max_pending_io_bytes
	* @param {number} compaction_min_segments
	* @param {CompressionCodec} compression
	* @param {boolean} statistics
	* @param {number} partition_ms
	* @param {number} initial_wall_ms
	* @param {number} initial_monotonic_ms
	* @param {string[]} retention_table_names
	* @param {Float64Array | number[]} retention_table_ages
	* @param {number | null | undefined} retention_max_age_ms
	* @param {boolean} keep_superseded_segments
	*/
	constructor(row_group_target_bytes, row_group_interval_ms, segment_max_bytes, segment_interval_ms, max_pending_io_bytes, compaction_min_segments, compression, statistics, partition_ms, initial_wall_ms, initial_monotonic_ms, retention_table_names, retention_table_ages, retention_max_age_ms, keep_superseded_segments) {
		const val3 = +row_group_target_bytes;
		const val4 = +row_group_interval_ms;
		const val5 = +segment_max_bytes;
		const val6 = +segment_interval_ms;
		const val7 = +max_pending_io_bytes;
		const val8 = +compaction_min_segments;
		const val9 = +compression;
		const val10 = +statistics;
		const val11 = +partition_ms;
		const val12 = +initial_wall_ms;
		const val13 = +initial_monotonic_ms;
		const val14 = +(isLikeNone(retention_max_age_ms) ? 0 : retention_max_age_ms);
		const val15 = +keep_superseded_segments;
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passArrayJsValueToWasm0(retention_table_names, wasm.__wbindgen_malloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passArrayF64ToWasm0(retention_table_ages, wasm.__wbindgen_malloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 8, 8);
			if (ptr0) {
				wasm.__externref_drop_slice(ptr0, len0);
				wasm.__wbindgen_free(ptr0, len0 * 4, 4);
			}
			throw e;
		}
		const ret = wasm.engine_new(val3, val4, val5, val6, val7, val8, val9, val10, val11, val12, val13, ptr0, len0, ptr1, len1, !isLikeNone(retention_max_age_ms), val14, val15);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		this.__wbg_ptr = ret[0];
		EngineFinalization.register(this, this.__wbg_ptr, this);
		return this;
	}
	/**
	* 取り出したセグメントの公開、またはコンパクションの完了の、ファイルサイズ (バイト) を返す。
	*
	* コンパクションの完了では、書き直したセグメントのファイルサイズを返す。
	* それ以外の通知では 0 を返す。
	* @returns {bigint}
	*/
	notificationBytes() {
		const ret = wasm.engine_notificationBytes(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 取り出したコミットの完了または失敗の、コミットの ID を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {bigint}
	*/
	notificationCommit() {
		const ret = wasm.engine_notificationCommit(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 取り出した復旧の完了の、削除を依頼した不完全なセグメントの数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationDeletedSegments() {
		return wasm.engine_notificationDeletedSegments(this.__wbg_ptr) >>> 0;
	}
	/**
	* 起動時刻では期限を過ぎているが、起動後の保持期間が経過するまで残すセグメントの合計バイト数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {bigint}
	*/
	notificationExpiryCandidateBytes() {
		const ret = wasm.engine_notificationExpiryCandidateBytes(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 起動時刻では期限を過ぎているが、起動後の保持期間が経過するまで残すパーティション数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationExpiryCandidatePartitions() {
		return wasm.engine_notificationExpiryCandidatePartitions(this.__wbg_ptr) >>> 0;
	}
	/**
	* 起動時刻では期限を過ぎているが、起動後の保持期間が経過するまで残すセグメント数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationExpiryCandidateSegments() {
		return wasm.engine_notificationExpiryCandidateSegments(this.__wbg_ptr) >>> 0;
	}
	/**
	* 取り出したパーティションの削除の、削除した合計バイト数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {bigint}
	*/
	notificationPartitionBytes() {
		const ret = wasm.engine_notificationPartitionBytes(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 取り出したパーティションの削除の、削除したセグメントの数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationPartitionSegments() {
		return wasm.engine_notificationPartitionSegments(this.__wbg_ptr) >>> 0;
	}
	/**
	* 取り出したパーティションの削除の、開始時刻 (エポックミリ秒) を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationPartitionStartMs() {
		return wasm.engine_notificationPartitionStartMs(this.__wbg_ptr);
	}
	/**
	* 取り出したパーティションの削除の、テーブルの名前を返す。
	*
	* それ以外の通知では空文字列を返す。
	* @returns {string}
	*/
	notificationPartitionTable() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_notificationPartitionTable(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 取り出したセグメントの公開・破棄、またはコンパクションの完了の、ファイルのパスを返す。
	*
	* 公開では確定済みのパスを、破棄では書き込み中だったファイルのパスを、コンパクションの
	* 完了では書き直したセグメントのパスを返す。コンパクションの中止では、対象から外した
	* セグメントのパスを返す (外したセグメントがなければ空文字列)。
	* それ以外の通知では空文字列を返す。
	* @returns {string}
	*/
	notificationPath() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_notificationPath(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 取り出した復旧の失敗の理由を返す。
	*
	* それ以外の通知では空文字列を返す。
	* @returns {string}
	*/
	notificationRecoveryReason() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_notificationRecoveryReason(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 取り出したコンパクションの完了の、置き換えた元のセグメントの数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationReplacedSegments() {
		return wasm.engine_notificationReplacedSegments(this.__wbg_ptr) >>> 0;
	}
	/**
	* 取り出したセグメントの公開・破棄、またはコンパクションの完了の、行数を返す。
	*
	* 公開では公開した行数を、破棄では失われた行数を、コンパクションの完了では書き直した
	* セグメントの行数を返す。それ以外の通知では 0 を返す。
	* @returns {bigint}
	*/
	notificationRows() {
		const ret = wasm.engine_notificationRows(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 取り出した復旧の完了の、削除を依頼した置き換え済みのセグメントの数を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationSupersededSegments() {
		return wasm.engine_notificationSupersededSegments(this.__wbg_ptr) >>> 0;
	}
	/**
	* 取り出したセグメントの破棄の、セグメントが属するテーブルの ID を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationTable() {
		return wasm.engine_notificationTable(this.__wbg_ptr) >>> 0;
	}
	/**
	* 完了していない書き込みの合計バイト数を返す。
	* @returns {number}
	*/
	pendingIoBytes() {
		return wasm.engine_pendingIoBytes(this.__wbg_ptr);
	}
	/**
	* 次に実行すべき I/O 操作を取り出し、その種類を返す。
	*
	* 実行すべき操作がない場合は `undefined` を返す。
	* 前回取り出した操作の内容は破棄される。
	* @returns {ActionKind | undefined}
	*/
	pollAction() {
		const ret = wasm.engine_pollAction(this.__wbg_ptr);
		return ret === 8 ? void 0 : ret;
	}
	/**
	* 次の通知を取り出し、その種類を返す。
	*
	* 通知がない場合は `undefined` を返す。
	* 前回取り出した通知の内容は破棄される。
	* @returns {NotificationKind | undefined}
	*/
	pollNotification() {
		const ret = wasm.engine_pollNotification(this.__wbg_ptr);
		return ret === 11 ? void 0 : ret;
	}
	/**
	* ファイルの読み込みの成功を、読んだ内容とともに通知する。
	* @param {bigint} operation
	* @param {Uint8Array | number[]} bytes
	*/
	readCompleted(operation, bytes) {
		const val2 = BigInt.asIntN(64, operation);
		const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.engine_readCompleted(this.__wbg_ptr, val2, ptr0, len0);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* 指定したパスを確定済みの一覧から外す。ファイルは削除しない
	*
	* I/O は行わず、ファイルの削除は呼び出し側の GC に任せる。
	* @param {string[]} paths
	* @returns {number}
	*/
	removeSealed(paths) {
		const ptr0 = passArrayJsValueToWasm0(paths, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.engine_removeSealed(this.__wbg_ptr, ptr0, len0);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] >>> 0;
	}
	/**
	* 指定したセグメントを、組み立て中のスキーマで書き直す
	*
	* スキーマは末尾へのカラム追加でなければならない。追加したカラムは NULL で埋める。
	* 元のセグメントは、カタログが新しいスナップショットを公開するまで一覧に残す。
	* @param {number} table
	* @param {string[]} paths
	* @param {string} lineage
	* @returns {boolean}
	*/
	rewriteSegments(table, paths, lineage) {
		const val3 = +table;
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passArrayJsValueToWasm0(paths, wasm.__wbindgen_malloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passStringToWasm0(lineage, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) {
				wasm.__externref_drop_slice(ptr0, len0);
				wasm.__wbindgen_free(ptr0, len0 * 4, 4);
			}
			throw e;
		}
		const ret = wasm.engine_rewriteSegments(this.__wbg_ptr, val3, ptr0, len0, ptr1, len1);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] !== 0;
	}
	/**
	* 入力を残したまま、小さなセグメントをまとめて書き直す
	*
	* Iceberg のカタログを新しいスナップショットへ切り替えるまで、元のデータファイルを
	* 読める状態に保つために使う。
	*
	* `tables` を指定した場合は、そのテーブルのセグメントだけを対象にする。カタログを
	* 更新できるのは登録しているテーブルだけであるため、ほかのテーブルを書き換えない。
	* @param {string[] | null} [tables]
	* @param {string | null} [lineage]
	* @returns {boolean}
	*/
	rewrite(tables, lineage) {
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = isLikeNone(tables) ? 0 : passArrayJsValueToWasm0(tables, wasm.__wbindgen_malloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = isLikeNone(lineage) ? 0 : passStringToWasm0(lineage, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) {
				wasm.__externref_drop_slice(ptr0, len0);
				wasm.__wbindgen_free(ptr0, len0 * 4, 4);
			}
			throw e;
		}
		const ret = wasm.engine_rewrite(this.__wbg_ptr, ptr0, len0, ptr1, len1);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] !== 0;
	}
	/**
	* 組み立て中のスキーマにカラムを 1 つ追加する。
	*
	* - `name`: カラム名
	* - `column_type`: データ型
	* - `nullable`: NULL を許容するかどうか
	* @param {string} name
	* @param {ColumnType} column_type
	* @param {boolean} nullable
	*/
	schemaAdd(name, column_type, nullable) {
		const val2 = +column_type;
		const val3 = +nullable;
		const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_schemaAdd(this.__wbg_ptr, ptr0, len0, val2, val3);
	}
	/**
	* 組み立て中のスキーマを空にする。
	*/
	schemaClear() {
		wasm.engine_schemaClear(this.__wbg_ptr);
	}
	/**
	* 組み立て中のスキーマに、カラムの既定値を設定する。
	*
	* 値は文字列で受け取る。真偽値は `true` か `false`、数値は 10 進表記である。
	* @param {string} name
	* @param {ColumnType} column_type
	* @param {string} value
	*/
	schemaSetDefault(name, column_type, value) {
		const val3 = +column_type;
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passStringToWasm0(value, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_schemaSetDefault(this.__wbg_ptr, ptr0, len0, val3, ptr1, len1);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* 確定済みのセグメントのファイルサイズ (バイト) を返す。
	* 添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {bigint}
	*/
	segmentBytes(index) {
		const ret = wasm.engine_segmentBytes(this.__wbg_ptr, index);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 確定済みのセグメントの数を返す。
	* @returns {number}
	*/
	segmentCount() {
		return wasm.engine_segmentCount(this.__wbg_ptr) >>> 0;
	}
	/**
	* 確定済みのセグメントの、まとめた範囲の最後の連番を返す。
	* 複数のセグメントをまとめたセグメントでなければ、連番と同じ値を返す。
	* 添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {bigint}
	*/
	segmentLastSequence(index) {
		const ret = wasm.engine_segmentLastSequence(this.__wbg_ptr, index);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 確定済みのセグメントのパーティションの幅 (ミリ秒) を返す。
	* 添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {number}
	*/
	segmentPartitionMs(index) {
		return wasm.engine_segmentPartitionMs(this.__wbg_ptr, index);
	}
	/**
	* 確定済みのセグメントのパーティションの開始時刻 (エポックミリ秒) を返す。
	* 添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {number}
	*/
	segmentPartitionStartMs(index) {
		return wasm.engine_segmentPartitionStartMs(this.__wbg_ptr, index);
	}
	/**
	* 確定済みのセグメントのパスを返す。添字が範囲外の場合は空文字列を返す。
	* @param {number} index
	* @returns {string}
	*/
	segmentPath(index) {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_segmentPath(this.__wbg_ptr, index);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 確定済みのセグメントの行数を返す。
	*
	* 行数が分からない (過去に書き込まれた) セグメント、および添字が範囲外の
	* 場合は `undefined` を返す。
	* @param {number} index
	* @returns {bigint | undefined}
	*/
	segmentRows(index) {
		const ret = wasm.engine_segmentRows(this.__wbg_ptr, index);
		return ret[0] === 0 ? void 0 : BigInt.asUintN(64, ret[1]);
	}
	/**
	* 確定済みのセグメントの、パーティションの中での連番を返す。
	* 添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {bigint}
	*/
	segmentSequence(index) {
		const ret = wasm.engine_segmentSequence(this.__wbg_ptr, index);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 確定済みのセグメントが属するテーブルの名前を返す。
	* 添字が範囲外の場合は空文字列を返す。
	* @param {number} index
	* @returns {string}
	*/
	segmentTable(index) {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.engine_segmentTable(this.__wbg_ptr, index);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 取り出した書き込みの、書き込むバイト列を取り出して返す。
	*
	* バイト列の所有権は呼び出し側へ移るため、同じ操作に対して 2 回目以降は
	* 空のバイト列を返す。書き込み以外の操作でも空のバイト列を返す。
	* @returns {Uint8Array}
	*/
	takeActionBytes() {
		const ret = wasm.engine_takeActionBytes(this.__wbg_ptr);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* 時刻が進んだことを通知する。
	*
	* `monotonic_ms` は、起動時と同じ時計で取得した単調時刻である。小数は切り捨てる。
	* @param {number} monotonic_ms
	*/
	tick(monotonic_ms) {
		const ret = wasm.engine_tick(this.__wbg_ptr, monotonic_ms);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
};
if (Symbol.dispose) Engine.prototype[Symbol.dispose] = Engine.prototype.free;
/**
* 生成した 3 ファイルを、Wasm のメモリから取り出すための値。
*/
var IcebergArtifacts = class IcebergArtifacts {
	static __wrap(ptr) {
		const obj = Object.create(IcebergArtifacts.prototype);
		obj.__wbg_ptr = ptr;
		IcebergArtifactsFinalization.register(obj, obj.__wbg_ptr, obj);
		return obj;
	}
	__destroy_into_raw() {
		const ptr = this.__wbg_ptr;
		this.__wbg_ptr = 0;
		IcebergArtifactsFinalization.unregister(this);
		return ptr;
	}
	free() {
		const ptr = this.__destroy_into_raw();
		wasm.__wbg_icebergartifacts_free(ptr, 0);
	}
	/**
	* 削除 manifest の場所を返す。削除ベクターが無い場合は `undefined` を返す。
	* @returns {string | undefined}
	*/
	deleteManifestPath() {
		const ret = wasm.icebergartifacts_deleteManifestPath(this.__wbg_ptr);
		let v1;
		if (ret[0] !== 0) {
			v1 = getStringFromWasm0(ret[0], ret[1]);
			wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		}
		return v1;
	}
	/**
	* manifest list が参照する manifest のパスを、並び順に返す。
	* @returns {string[]}
	*/
	manifestPaths() {
		const ret = wasm.icebergartifacts_manifestPaths(this.__wbg_ptr);
		var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* この版の manifest list のエントリーを、JSON のテキストで返す。
	*
	* 次の版の生成に渡すことで、前の版の manifest を引き継ぐ。
	* @returns {string}
	*/
	manifests() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.icebergartifacts_manifests(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* テーブル、metadata.json、manifest list、manifest の場所をこの順に返す。
	* @returns {string[]}
	*/
	paths() {
		const ret = wasm.icebergartifacts_paths(this.__wbg_ptr);
		var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* 削除 manifest の内容を取り出す。
	* @returns {Uint8Array}
	*/
	takeDeleteManifest() {
		const ret = wasm.icebergartifacts_takeDeleteManifest(this.__wbg_ptr);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* 残るファイルごとに、先頭の行 ID、追加時のスナップショット ID、sequence number を返す。
	* @returns {BigInt64Array}
	*/
	takeFileOrigins() {
		const ret = wasm.icebergartifacts_takeFileOrigins(this.__wbg_ptr);
		var v1 = getArrayI64FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
		return v1;
	}
	/**
	* manifest list の内容を取り出す。
	* @returns {Uint8Array}
	*/
	takeManifestList() {
		const ret = wasm.icebergartifacts_takeManifestList(this.__wbg_ptr);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* manifest の内容を取り出す。
	* @returns {Uint8Array}
	*/
	takeManifest() {
		const ret = wasm.icebergartifacts_takeManifest(this.__wbg_ptr);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* metadata.json の内容を取り出す。
	* @returns {Uint8Array}
	*/
	takeMetadata() {
		const ret = wasm.icebergartifacts_takeMetadata(this.__wbg_ptr);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
};
if (Symbol.dispose) IcebergArtifacts.prototype[Symbol.dispose] = IcebergArtifacts.prototype.free;
/**
* JSON の値を写す先の、型付きのカラムのデータ型。
*
* 時刻は、JSON の中での表記ごとに値を分けている。
* @enum {0 | 1 | 2 | 3 | 4 | 5 | 6}
*/
const JsonColumnType = Object.freeze({
	/**
	* 真偽値。
	*/
	Boolean: 0,
	"0": "Boolean",
	/**
	* 符号付き 64 bit 整数。
	*/
	Int64: 1,
	"1": "Int64",
	/**
	* 64 bit 浮動小数点数。
	*/
	Float64: 2,
	"2": "Float64",
	/**
	* UTF-8 文字列。
	*/
	String: 3,
	"3": "String",
	/**
	* 時刻。RFC 3339 の文字列から変換する。
	*/
	TimestampRfc3339: 4,
	"4": "TimestampRfc3339",
	/**
	* 時刻。1970-01-01T00:00:00 (UTC) からの秒数を表す数値から変換する。
	*/
	TimestampUnixSeconds: 5,
	"5": "TimestampUnixSeconds",
	/**
	* 時刻。1970-01-01T00:00:00 (UTC) からのミリ秒数を表す数値から変換する。
	*/
	TimestampUnixMillis: 6,
	"6": "TimestampUnixMillis"
});
Object.freeze({
	/**
	* 起動時の復旧の完了。
	*/
	Ready: 0,
	"0": "Ready",
	/**
	* 起動時の復旧の失敗。
	*/
	RecoveryFailed: 1,
	"1": "RecoveryFailed",
	/**
	* セグメントの公開。
	*/
	SegmentSealed: 2,
	"2": "SegmentSealed",
	/**
	* セグメントの破棄。
	*/
	SegmentFailed: 3,
	"3": "SegmentFailed",
	/**
	* コミットの完了。
	*/
	CommitCompleted: 4,
	"4": "CommitCompleted",
	/**
	* コミットの失敗。
	*/
	CommitFailed: 5,
	"5": "CommitFailed",
	/**
	* コンパクションの完了。
	*/
	CompactionCompleted: 6,
	"6": "CompactionCompleted",
	/**
	* コンパクションの中止。
	*/
	CompactionFailed: 7,
	"7": "CompactionFailed",
	/**
	* 期限切れのパーティションのドロップ。
	*/
	PartitionDropped: 8,
	"8": "PartitionDropped",
	/**
	* 期限切れのパーティションのドロップに失敗した。
	*/
	PartitionDropFailed: 9,
	"9": "PartitionDropFailed",
	/**
	* リテンションによるコンパクションの中止。
	*/
	CompactionCancelledByRetention: 10,
	"10": "CompactionCancelledByRetention"
});
/**
* 読み出した Parquet ファイル 1 つ分の状態。
*
* コンストラクタではバイト列を保持するだけで、Footer の検証と列の読み出しは
* [`ParquetFile::read`] で行う。
* 列の値は、型ごとの `takeColumn*` で取り出す。取り出した列は再利用できない。
*/
var ParquetFile = class {
	__destroy_into_raw() {
		const ptr = this.__wbg_ptr;
		this.__wbg_ptr = 0;
		ParquetFileFinalization.unregister(this);
		return ptr;
	}
	free() {
		const ptr = this.__destroy_into_raw();
		wasm.__wbg_parquetfile_free(ptr, 0);
	}
	/**
	* ファイルの全体を保持する。
	*
	* Footer の検証と列の読み出しは [`ParquetFile::read`] で行う。データ本体は
	* この時点では読まない。
	* @param {Uint8Array | number[]} bytes
	*/
	constructor(bytes) {
		const ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.parquetfile_new(ptr0, len0);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		this.__wbg_ptr = ret[0];
		ParquetFileFinalization.register(this, this.__wbg_ptr, this);
		return this;
	}
	/**
	* 実際に読み出した行数を返す。
	* @returns {number}
	*/
	readRows() {
		return wasm.parquetfile_readRows(this.__wbg_ptr) >>> 0;
	}
	/**
	* 指定したカラムを、すべてのローグループから読み出す。
	*
	* 読み出した結果は、型ごとの `takeColumn*` で取り出す。このメソッドは 1 回だけ
	* 呼べる。読み出した後に再度呼ぶと失敗する。
	* @param {string[]} columns
	* @param {number} max_rows
	* @param {number} max_decoded_bytes
	* @param {number} max_page_bytes
	*/
	read(columns, max_rows, max_decoded_bytes, max_page_bytes) {
		const val2 = +max_rows;
		const val3 = +max_decoded_bytes;
		const val4 = +max_page_bytes;
		const ptr0 = passArrayJsValueToWasm0(columns, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.parquetfile_read(this.__wbg_ptr, ptr0, len0, val2, val3, val4);
		if (ret[1]) throw takeFromExternrefTable0(ret[0]);
	}
	/**
	* BINARY のカラムの、値ごとの長さを取り出す。
	*
	* [`ParquetFile::take_column_binary`] の直後にだけ呼べる。
	* @param {number} index
	* @returns {Uint32Array}
	*/
	takeColumnBinaryLengths(index) {
		const ret = wasm.parquetfile_takeColumnBinaryLengths(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* BINARY のカラムの値を、すべての値を連結したバイト列として取り出す。
	*
	* 値ごとの長さは [`ParquetFile::take_column_binary_lengths`] で取り出す。
	* @param {number} index
	* @returns {Uint8Array}
	*/
	takeColumnBinary(index) {
		const ret = wasm.parquetfile_takeColumnBinary(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* BOOLEAN のカラムの値を、1 値 1 バイトの並びとして取り出す。
	* @param {number} index
	* @returns {Uint8Array}
	*/
	takeColumnBoolean(index) {
		const ret = wasm.parquetfile_takeColumnBoolean(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* FLOAT32 のカラムの値を取り出す。
	* @param {number} index
	* @returns {Float32Array}
	*/
	takeColumnFloat32(index) {
		const ret = wasm.parquetfile_takeColumnFloat32(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* FLOAT64 のカラムの値を取り出す。
	* @param {number} index
	* @returns {Float64Array}
	*/
	takeColumnFloat64(index) {
		const ret = wasm.parquetfile_takeColumnFloat64(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
		return v1;
	}
	/**
	* INT32 のカラムの値を取り出す。
	* @param {number} index
	* @returns {Int32Array}
	*/
	takeColumnInt32(index) {
		const ret = wasm.parquetfile_takeColumnInt32(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayI32FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* INT64 のカラムの値を取り出す。
	* @param {number} index
	* @returns {BigInt64Array}
	*/
	takeColumnInt64(index) {
		const ret = wasm.parquetfile_takeColumnInt64(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayI64FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
		return v1;
	}
	/**
	* STRING のカラムの値を取り出す。
	* @param {number} index
	* @returns {string[]}
	*/
	takeColumnString(index) {
		const ret = wasm.parquetfile_takeColumnString(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* TIMESTAMP のカラムの値を、UTC のマイクロ秒として取り出す。
	* @param {number} index
	* @returns {BigInt64Array}
	*/
	takeColumnTimestamp(index) {
		const ret = wasm.parquetfile_takeColumnTimestamp(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayI64FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
		return v1;
	}
	/**
	* カラムの行ごとの有効フラグを、1 値 1 バイトの並びとして取り出す。
	*
	* NULL を許容しないカラムでは `undefined` を返す。値の取り出しより先に呼ぶ。
	* @param {number} index
	* @returns {Uint8Array | undefined}
	*/
	takeColumnValidity(index) {
		const ret = wasm.parquetfile_takeColumnValidity(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		let v1;
		if (ret[0] !== 0) {
			v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
			wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		}
		return v1;
	}
	/**
	* VARIANT のカラムの値を、行ごとの JSON のテキストとして取り出す。
	* @param {number} index
	* @returns {string[]}
	*/
	takeVariantJson(index) {
		const ret = wasm.parquetfile_takeVariantJson(this.__wbg_ptr, index);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
		var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* 行数の上限で打ち切ったかどうかを返す。
	* @returns {boolean}
	*/
	truncated() {
		return wasm.parquetfile_truncated(this.__wbg_ptr) !== 0;
	}
};
if (Symbol.dispose) ParquetFile.prototype[Symbol.dispose] = ParquetFile.prototype.free;
/**
* 削除ベクターを 1 つ含む Puffin ファイルを組み立てる。
*
* `request` は、データファイルごとの削除位置を持つ JSON 配列である。
*
* ```json
* [
*   {
*     "referencedDataFile": "opfs://ake/tables/events/data/000000.parquet",
*     "positions": ["0", "5", "9"]
*   }
* ]
* ```
*
* 位置は 10 進文字列で受け取り、64 bit 整数として読む。返すバイト列には、
* データファイルごとに `deletion-vector-v1` の Blob が入る。
* @param {string} request
* @returns {Uint8Array}
*/
function buildDeletionVectors(request) {
	const ptr0 = passStringToWasm0(request, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
	const len0 = WASM_VECTOR_LEN;
	const ret = wasm.buildDeletionVectors(ptr0, len0);
	if (ret[3]) throw takeFromExternrefTable0(ret[2]);
	var v2 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
	wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
	return v2;
}
/**
* カタログにある Iceberg のスキーマと、登録する Parquet のカラム定義を照合する。
*
* `definitions` はカラム定義の配列を含む JSON である。不正な入力は例外にする。
* @param {string} metadata
* @param {string} definitions
* @returns {boolean}
*/
function icebergSchemaMatches(metadata, definitions) {
	let ptr0, len0, ptr1, len1;
	try {
		ptr0 = passStringToWasm0(metadata, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		len0 = WASM_VECTOR_LEN;
		ptr1 = passStringToWasm0(definitions, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		len1 = WASM_VECTOR_LEN;
	} catch (e) {
		if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
		if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
		throw e;
	}
	const ret = wasm.icebergSchemaMatches(ptr0, len0, ptr1, len1);
	if (ret[2]) throw takeFromExternrefTable0(ret[1]);
	return ret[0] !== 0;
}
/**
* 保持する版と確定済みファイルの情報から、Iceberg のスナップショットを生成する。
*
* `request` は境界用の JSON。ファイルのサイズ・行数・行 ID・カラム統計の 64 bit 整数は
* 10 進文字列で受ける。`sync` は manifest と manifest list に使う 32 バイトである。
* 不正な入力や Iceberg v3 以外のメタデータを受けたときは例外を投げる。
* @param {string} request
* @param {Uint8Array | number[]} sync
* @returns {IcebergArtifacts}
*/
function icebergSnapshot(request, sync) {
	let ptr0, len0, ptr1, len1;
	try {
		ptr0 = passStringToWasm0(request, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		len0 = WASM_VECTOR_LEN;
		ptr1 = passArray8ToWasm0(sync, wasm.__wbindgen_malloc);
		len1 = WASM_VECTOR_LEN;
	} catch (e) {
		if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
		if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
		throw e;
	}
	const ret = wasm.icebergSnapshot(ptr0, len0, ptr1, len1);
	if (ret[2]) throw takeFromExternrefTable0(ret[1]);
	return IcebergArtifacts.__wrap(ret[0]);
}
/**
* 記録されているパニックのメッセージを返す。
*
* パニックしていない場合は空文字列を返す。長いメッセージは途中で切れており、
* 切れた位置の不完全な文字は U+FFFD に置き換わる。
* @returns {string}
*/
function panic_message() {
	let deferred1_0;
	let deferred1_1;
	try {
		const ret = wasm.panic_message();
		deferred1_0 = ret[0];
		deferred1_1 = ret[1];
		return getStringFromWasm0(ret[0], ret[1]);
	} finally {
		wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
	}
}
/**
* このインスタンスでパニックが発生したかどうかを返す。
*
* `true` を返した後は、このインスタンスのどのエンジンも使ってはならない。
* @returns {boolean}
*/
function panicked() {
	return wasm.panicked() !== 0;
}
/**
* ファイル末尾のバイト列と、ファイル全体の長さから Footer を読み、JSON で返す。
*
* `tail` はファイルの末尾のバイト列である。`file_len` はファイル全体の長さである。
* `max_footer_bytes` は Footer のメタデータのバイト数の上限である。
*
* 返す JSON は次の形である。
*
* ```text
* {"numRows":"6","numRowGroups":3,"rowGroupRows":["2","2","2"],"footerBytes":123,"columns":[{"name":"value","type":"int64","nullable":false}]}
* ```
*
* `numRows` は 64 bit 整数を正確に表すため、10 進数の文字列にする。
* @param {Uint8Array | number[]} tail
* @param {bigint} file_len
* @param {number} max_footer_bytes
* @returns {string}
*/
function parquetFooter(tail, file_len, max_footer_bytes) {
	let deferred5_0;
	let deferred5_1;
	try {
		const val2 = BigInt.asIntN(64, file_len);
		const val3 = +max_footer_bytes;
		const ptr0 = passArray8ToWasm0(tail, wasm.__wbindgen_malloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.parquetFooter(ptr0, len0, val2, val3);
		var ptr4 = ret[0];
		var len4 = ret[1];
		if (ret[3]) {
			ptr4 = 0;
			len4 = 0;
			throw takeFromExternrefTable0(ret[2]);
		}
		deferred5_0 = ptr4;
		deferred5_1 = len4;
		return getStringFromWasm0(ptr4, len4);
	} finally {
		wasm.__wbindgen_free(deferred5_0, deferred5_1, 1);
	}
}
/**
* 削除ベクターの Blob を検証する。
*
* 長さ、Magic、CRC-32 を確かめる。壊れている場合はエラーを返す。
* @param {Uint8Array | number[]} blob
*/
function verifyDeletionVector(blob) {
	const ptr0 = passArray8ToWasm0(blob, wasm.__wbindgen_malloc);
	const len0 = WASM_VECTOR_LEN;
	const ret = wasm.verifyDeletionVector(ptr0, len0);
	if (ret[1]) throw takeFromExternrefTable0(ret[0]);
}
function __wbg_get_imports() {
	return {
		__proto__: null,
		"./ake_wasm_bg.js": {
			__proto__: null,
			__wbg_Error_208446807d0d1e30: function(arg0, arg1) {
				return Error(getStringFromWasm0(arg0, arg1));
			},
			__wbg___wbindgen_string_get_7ce8eee7fd327545: function(arg0, arg1) {
				const obj = arg1;
				const ret = typeof obj === "string" ? obj : void 0;
				var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
				var len1 = WASM_VECTOR_LEN;
				getDataViewMemory0().setInt32((arg0 >>> 0) + 4, len1, true);
				getDataViewMemory0().setInt32(arg0 >>> 0, ptr1, true);
			},
			__wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
				throw new Error(getStringFromWasm0(arg0, arg1));
			},
			__wbindgen_generic_0000000000000001: function(arg0, arg1) {
				return getStringFromWasm0(arg0, arg1);
			},
			__wbindgen_init_externref_table: function() {
				const table = wasm.__wbindgen_externrefs;
				table.set(0, void 0);
				table.set(1024, void 0);
				table.set(1025, null);
				table.set(1026, true);
				table.set(1027, false);
			}
		}
	};
}
const EngineFinalization = typeof FinalizationRegistry === "undefined" ? {
	register: () => {},
	unregister: () => {}
} : new FinalizationRegistry((ptr) => wasm.__wbg_engine_free(ptr, 1));
const IcebergArtifactsFinalization = typeof FinalizationRegistry === "undefined" ? {
	register: () => {},
	unregister: () => {}
} : new FinalizationRegistry((ptr) => wasm.__wbg_icebergartifacts_free(ptr, 1));
const ParquetFileFinalization = typeof FinalizationRegistry === "undefined" ? {
	register: () => {},
	unregister: () => {}
} : new FinalizationRegistry((ptr) => wasm.__wbg_parquetfile_free(ptr, 1));
function addToExternrefTable0(obj) {
	const idx = wasm.__externref_table_alloc();
	wasm.__wbindgen_externrefs.set(idx, obj);
	return idx;
}
function getArrayF32FromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}
function getArrayF64FromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}
function getArrayI32FromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return getInt32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}
function getArrayI64FromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return getBigInt64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}
function getArrayJsValueFromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	const mem = getDataViewMemory0();
	const result = [];
	for (let i = ptr; i < ptr + 4 * len; i += 4) result.push(wasm.__wbindgen_externrefs.get(mem.getUint32(i, true)));
	wasm.__externref_drop_slice(ptr, len);
	return result;
}
function getArrayU32FromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}
function getArrayU8FromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}
let cachedBigInt64ArrayMemory0 = null;
function getBigInt64ArrayMemory0() {
	if (cachedBigInt64ArrayMemory0 === null || cachedBigInt64ArrayMemory0.byteLength === 0) cachedBigInt64ArrayMemory0 = new BigInt64Array(wasm.memory.buffer);
	return cachedBigInt64ArrayMemory0;
}
let cachedBigUint64ArrayMemory0 = null;
function getBigUint64ArrayMemory0() {
	if (cachedBigUint64ArrayMemory0 === null || cachedBigUint64ArrayMemory0.byteLength === 0) cachedBigUint64ArrayMemory0 = new BigUint64Array(wasm.memory.buffer);
	return cachedBigUint64ArrayMemory0;
}
let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
	if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || cachedDataViewMemory0.buffer.detached === void 0 && cachedDataViewMemory0.buffer !== wasm.memory.buffer) cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
	return cachedDataViewMemory0;
}
let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
	if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
	return cachedFloat32ArrayMemory0;
}
let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
	if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
	return cachedFloat64ArrayMemory0;
}
let cachedInt32ArrayMemory0 = null;
function getInt32ArrayMemory0() {
	if (cachedInt32ArrayMemory0 === null || cachedInt32ArrayMemory0.byteLength === 0) cachedInt32ArrayMemory0 = new Int32Array(wasm.memory.buffer);
	return cachedInt32ArrayMemory0;
}
function getStringFromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}
let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
	if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
	return cachedUint32ArrayMemory0;
}
let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
	if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
	return cachedUint8ArrayMemory0;
}
function isLikeNone(x) {
	return x === void 0 || x === null;
}
function passArray32ToWasm0(arg, malloc) {
	const ptr = malloc(arg.length * 4, 4) >>> 0;
	getUint32ArrayMemory0().set(arg, ptr / 4);
	WASM_VECTOR_LEN = arg.length;
	return ptr;
}
function passArray64ToWasm0(arg, malloc) {
	const ptr = malloc(arg.length * 8, 8) >>> 0;
	getBigUint64ArrayMemory0().set(arg, ptr / 8);
	WASM_VECTOR_LEN = arg.length;
	return ptr;
}
function passArray8ToWasm0(arg, malloc) {
	const ptr = malloc(arg.length * 1, 1) >>> 0;
	getUint8ArrayMemory0().set(arg, ptr / 1);
	WASM_VECTOR_LEN = arg.length;
	return ptr;
}
function passArrayF32ToWasm0(arg, malloc) {
	const ptr = malloc(arg.length * 4, 4) >>> 0;
	getFloat32ArrayMemory0().set(arg, ptr / 4);
	WASM_VECTOR_LEN = arg.length;
	return ptr;
}
function passArrayF64ToWasm0(arg, malloc) {
	const ptr = malloc(arg.length * 8, 8) >>> 0;
	getFloat64ArrayMemory0().set(arg, ptr / 8);
	WASM_VECTOR_LEN = arg.length;
	return ptr;
}
function passArrayJsValueToWasm0(array, malloc) {
	const ptr = malloc(array.length * 4, 4) >>> 0;
	for (let i = 0; i < array.length; i++) {
		const add = addToExternrefTable0(array[i]);
		getDataViewMemory0().setUint32(ptr + 4 * i, add, true);
	}
	WASM_VECTOR_LEN = array.length;
	return ptr;
}
function passStringToWasm0(arg, malloc, realloc) {
	if (realloc === void 0) {
		const buf = cachedTextEncoder.encode(arg);
		const ptr = malloc(buf.length, 1) >>> 0;
		getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
		WASM_VECTOR_LEN = buf.length;
		return ptr;
	}
	let len = arg.length;
	let ptr = malloc(len, 1) >>> 0;
	const mem = getUint8ArrayMemory0();
	let offset = 0;
	for (; offset < len; offset++) {
		const code = arg.charCodeAt(offset);
		if (code > 127) break;
		mem[ptr + offset] = code;
	}
	if (offset !== len) {
		if (offset !== 0) arg = arg.slice(offset);
		ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
		const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
		const ret = cachedTextEncoder.encodeInto(arg, view);
		offset += ret.written;
		ptr = realloc(ptr, len, offset, 1) >>> 0;
	}
	WASM_VECTOR_LEN = offset;
	return ptr;
}
function takeFromExternrefTable0(idx) {
	const value = wasm.__wbindgen_externrefs.get(idx);
	wasm.__externref_table_dealloc(idx);
	return value;
}
let cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 0x7ff00000;
let numBytesDecoded = 0;
function decodeText(bytes) {
	numBytesDecoded += bytes.length;
	if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
		cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
		cachedTextDecoder.decode();
		numBytesDecoded = bytes.length;
	}
	return cachedTextDecoder.decode(bytes);
}
const cachedTextEncoder = new TextEncoder();
if (!("encodeInto" in cachedTextEncoder)) cachedTextEncoder.encodeInto = function(arg, view) {
	const buf = cachedTextEncoder.encode(arg);
	view.set(buf);
	return {
		read: arg.length,
		written: buf.length
	};
};
let WASM_VECTOR_LEN = 0;
let wasm;
function __wbg_finalize_init(instance, module) {
	wasm = instance.exports;
	cachedBigInt64ArrayMemory0 = null;
	cachedBigUint64ArrayMemory0 = null;
	cachedDataViewMemory0 = null;
	cachedFloat32ArrayMemory0 = null;
	cachedFloat64ArrayMemory0 = null;
	cachedInt32ArrayMemory0 = null;
	cachedUint32ArrayMemory0 = null;
	cachedUint8ArrayMemory0 = null;
	wasm.__wbindgen_start();
	return wasm;
}
async function __wbg_load(module, imports) {
	if (typeof Response === "function" && module instanceof Response) {
		if (!module.ok) throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
		if (typeof WebAssembly.instantiateStreaming === "function") try {
			return await WebAssembly.instantiateStreaming(module, imports);
		} catch (e) {
			if (expectedResponseType(module.type) && module.headers.get("Content-Type") !== "application/wasm") console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);
			else throw e;
		}
		const bytes = await module.arrayBuffer();
		return await WebAssembly.instantiate(bytes, imports);
	} else {
		const instance = await WebAssembly.instantiate(module, imports);
		if (instance instanceof WebAssembly.Instance) return {
			instance,
			module
		};
		else return instance;
	}
	function expectedResponseType(type) {
		switch (type) {
			case "basic":
			case "cors":
			case "default": return true;
		}
		return false;
	}
}
let __wbg_init_promise;
async function __wbg_init(module_or_path) {
	if (wasm !== void 0) return wasm;
	if (__wbg_init_promise === void 0) {
		__wbg_init_promise = __wbg_init_once(module_or_path);
		__wbg_init_promise.catch(() => {
			__wbg_init_promise = void 0;
		});
	}
	return __wbg_init_promise;
}
async function __wbg_init_once(module_or_path) {
	if (module_or_path !== void 0) {
		if (Object.getPrototypeOf(module_or_path) === Object.prototype) ({module_or_path} = module_or_path);
		else console.warn("using deprecated parameters for the initialization function; pass a single object instead");
	}
	const imports = __wbg_get_imports();
	if (typeof module_or_path === "string" || typeof Request === "function" && module_or_path instanceof Request || typeof URL === "function" && module_or_path instanceof URL) module_or_path = fetch(module_or_path);
	const { instance, module } = await __wbg_load(await module_or_path, imports);
	return __wbg_finalize_init(instance, module);
}
ColumnType.Boolean, ColumnType.Int32, ColumnType.Int64, ColumnType.Float32, ColumnType.Float64, ColumnType.Binary, ColumnType.String;
JsonColumnType.Boolean, JsonColumnType.Int64, JsonColumnType.Float64, JsonColumnType.String, JsonColumnType.TimestampRfc3339, JsonColumnType.TimestampUnixSeconds, JsonColumnType.TimestampUnixMillis;
CompressionCodec.Uncompressed, CompressionCodec.Zstd;
/**
* Wasm のインスタンスの準備。最初にエンジンを作るときに始める
*
* 生成された境界のコードは、モジュールごとにインスタンスを 1 つだけ持つ。
* そのため、同じ JavaScript の実行環境で作るエンジンは、すべて同じインスタンスの上で動く。
*/
let instantiation;
/**
* インスタンスを使えなくした失敗の内容。使える間は undefined
*
* パニックのメッセージ、またはパニックの記録を伴わないトラップの内容を保持する。
*/
let panicReport;
/** 使用中のエンジンごとの、パニックを受け取る関数 */
const panicListeners = /* @__PURE__ */ new Set();
/** Wasm のバイト列からインスタンスを準備する。準備済みであれば何もしない */
async function instantiate(wasm) {
	instantiation ??= (async () => {
		await __wbg_init({ module_or_path: wasm });
	})();
	try {
		await instantiation;
	} catch (error) {
		instantiation = void 0;
		throw error;
	}
}
/** パニックまたはトラップの後であれば、インスタンスを使えないことを例外として投げる */
function ensureNotPanicked() {
	if (panicReport !== void 0) throw new Error(`wasm instance is unusable after a panic or trap: message=${panicReport}`);
}
/**
* 呼び出しが投げた例外から、インスタンスを使えなくする失敗の内容を取り出す
*
* パニックが記録されていれば、そのメッセージを返す。記録がなくても、例外が Wasm のトラップで
* あれば、その内容を返す。メモリの確保に失敗した場合は、パニックとして記録されずにトラップ
* するためである。どちらでもない (エンジンが返した通常の失敗である) 場合は undefined を返す。
*/
function fatalMessage(error) {
	if (panicked()) try {
		return panic_message();
	} catch {
		return "message is unavailable";
	}
	if (error instanceof WebAssembly.RuntimeError) return `trapped without a panic record: ${error.message}`;
}
/**
* パニックまたはトラップが発生していれば、使用中のすべてのエンジンへ知らせる
*
* その後は、エンジンの内部の状態が分からない。インスタンスを共有しているため、
* 失敗を起こしたエンジンだけでなく、すべてのエンジンを使えなくする。
*/
function reportPanic(error) {
	if (panicReport !== void 0) return;
	const message = fatalMessage(error);
	if (message === void 0) return;
	panicReport = message;
	const listeners = [...panicListeners];
	panicListeners.clear();
	for (const listener of listeners) listener(message);
}
/**
* Wasm の関数を呼び出す
*
* 呼び出しが例外を投げた場合は、パニックまたはトラップによるものかどうかを必ず確かめる。
* エンジンが返す通常の失敗と違い、これらの後はインスタンスを使い続けられないためである。
*/
function call(body) {
	ensureNotPanicked();
	try {
		return body();
	} catch (error) {
		reportPanic(error);
		throw error;
	}
}
/** Wasm のインスタンスの準備が始まっているかを返す */
function wasmReady() {
	return instantiation !== void 0;
}
/**
* Wasm のインスタンスを、バイト列から準備する
*
* インスタンスは JavaScript の実行環境ごとに 1 つだけ持つ。既に準備済みの場合は
* 何もしない。準備中の場合は、その準備の完了を待ち、渡されたバイト列は使わない。
* 準備に失敗した場合はリジェクトし、次の呼び出しで新しいバイト列を使える。Wasm が
* パニックした後は復帰しない。呼び直しても例外を投げずに解決するが、インスタンスは
* 使えないままである。
*/
async function initWasm(wasm) {
	await instantiate(wasm);
}
/** 既に始まっている Wasm の準備を待つ */
async function waitForWasm() {
	if (instantiation === void 0) throw new Error("wasm is not initialized");
	await instantiation;
}
/** 初期化済みの Wasm の関数を呼び、パニックを通常のエラーと区別する */
function callInitializedWasm(body) {
	return call(body);
}
// src/wasm_loader.ts
let loading;
/** まだ準備を始めていなければ、配布用の Wasm を取得して初期化する */
async function ensurePackagedWasm() {
	if (wasmReady()) {
		await waitForWasm();
		return;
	}
	loading ??= fetchAndInitialize();
	try {
		await loading;
	} finally {
		loading = void 0;
	}
}
async function fetchAndInitialize() {
	const response = await fetch(ake_wasm_bg_default);
	if (!response.ok) throw new Error(`wasm could not be fetched: url=${ake_wasm_bg_default}, status=${response.status}`);
	await initWasm(await response.arrayBuffer());
}
// src/api/parquet.ts
/** 読み取りの既定の行数の上限 */
const DEFAULT_MAX_ROWS = 1e6;
/** 読み取りの既定の、読み出した値の推定バイト数の上限 */
const DEFAULT_MAX_DECODED_BYTES = 268435456;
/** 読み取りの既定の、1 ページの展開後のバイト数の上限 */
const DEFAULT_MAX_PAGE_BYTES = 16777216;
/** 読み取りの既定の、Footer のメタデータのバイト数の上限 */
const DEFAULT_MAX_FOOTER_BYTES = 16777216;
/** 読み取りの既定の、ファイル全体のバイト数の上限 */
const DEFAULT_MAX_BYTES = 0x8000000;
/** wasm32 の usize で表せる最大値 */
const MAX_WASM_USIZE = 0xffffffff;
/** Parquet を読むときに投げるエラー */
var ParquetReadError = class extends Error {
	name = "ParquetReadError";
	/** 失敗の種類 */
	kind;
	constructor(kind, message, options) {
		super(message, options);
		this.kind = kind;
	}
};
/** 対応していない形式のファイルによるエラーかどうかを返す */
function isUnsupportedParquetError(error) {
	return error instanceof ParquetReadError && error.kind === "unsupported";
}
/** 壊れたファイルによるエラーかどうかを返す */
function isInvalidParquetError(error) {
	return error instanceof ParquetReadError && error.kind === "invalid";
}
/** 読み取りの上限を超えたエラーかどうかを返す */
function isTooLargeParquetError(error) {
	return error instanceof ParquetReadError && error.kind === "tooLarge";
}
/** 存在しないカラムを要求したエラーかどうかを返す */
function isUnknownParquetColumnError(error) {
	return error instanceof ParquetReadError && error.kind === "unknownColumn";
}
/** 読めないカラムを要求したエラーかどうかを返す */
function isUnsupportedParquetColumnError(error) {
	return error instanceof ParquetReadError && error.kind === "unsupportedColumn";
}
/** Footer だけを読む。ファイル全体をメモリに載せない */
async function readParquetFooter(source, options = {}) {
	const maxFooterBytes = normalizeLimit(options.maxFooterBytes, DEFAULT_MAX_FOOTER_BYTES, "maxFooterBytes");
	const size = sourceSize(source);
	if (size < 12) throw new ParquetReadError("invalid", `file is too short: size=${size}`);
	options.signal?.throwIfAborted();
	await ensurePackagedWasm();
	if (!isMagic(await readSourceRange(source, 0, 4, options.signal))) throw new ParquetReadError("invalid", "file does not start with the magic bytes");
	const trailer = await readSourceRange(source, size - 8, size, options.signal);
	if (!isMagic(trailer.subarray(4, 8))) throw new ParquetReadError("invalid", "file does not end with the magic bytes");
	const footerLength = new DataView(trailer.buffer, trailer.byteOffset, trailer.byteLength).getUint32(0, true);
	if (footerLength > maxFooterBytes) throw new ParquetReadError("tooLarge", `footer size limit exceeded: size=${footerLength}, limit=${maxFooterBytes}`);
	if (footerLength > size - 12) throw new ParquetReadError("invalid", `footer length exceeds the file size: size=${footerLength}, fileSize=${size}`);
	const tail = await readSourceRange(source, size - 8 - footerLength, size, options.signal);
	let json;
	try {
		json = callInitializedWasm(() => parquetFooter(tail, BigInt(size), maxFooterBytes));
	} catch (error) {
		throw mapWasmError(error);
	}
	return parseFooterJson(json);
}
/** 行数だけを返す。Footer だけを読む */
async function numRows(source, options = {}) {
	return (await readParquetFooter(source, options)).numRows;
}
/** 指定した列を読み出す */
async function readParquetColumns(source, options = {}) {
	const footer = await readParquetFooter(source, options);
	const maxRows = normalizeLimit(options.maxRows, DEFAULT_MAX_ROWS, "maxRows");
	const maxDecodedBytes = normalizeLimit(options.maxDecodedBytes, DEFAULT_MAX_DECODED_BYTES, "maxDecodedBytes");
	const maxPageBytes = normalizeLimit(options.maxPageBytes, DEFAULT_MAX_PAGE_BYTES, "maxPageBytes");
	const maxBytes = normalizeLimit(options.maxBytes, DEFAULT_MAX_BYTES, "maxBytes");
	const size = sourceSize(source);
	if (size > maxBytes) throw new ParquetReadError("tooLarge", `file size limit exceeded: size=${size}, limit=${maxBytes}`);
	const selected = selectColumns(footer, options.columns);
	if (selected.length === 0) {
		let rows = 0;
		let truncated = false;
		for (const rowGroupRows of footer.rowGroupRows) {
			const nextRows = rows + rowGroupRows;
			if (nextRows > maxRows) {
				truncated = true;
				break;
			}
			rows = nextRows;
		}
		return {
			numRows: rows,
			columns: [],
			truncated
		};
	}
	const bytes = await readSourceAll(source, maxBytes, options.signal);
	await ensurePackagedWasm();
	let file;
	try {
		file = callInitializedWasm(() => new ParquetFile(bytes));
	} catch (error) {
		throw mapWasmError(error);
	}
	try {
		const names = selected.map((column) => column.name);
		callInitializedWasm(() => {
			file.read(names, maxRows, maxDecodedBytes, maxPageBytes);
		});
		const readRows = file.readRows();
		const truncated = file.truncated();
		const columns = [];
		for (const [index, info] of selected.entries()) columns.push(readColumnData(file, info, index));
		return {
			numRows: readRows,
			columns,
			truncated
		};
	} catch (error) {
		throw mapWasmError(error);
	} finally {
		try {
			callInitializedWasm(() => {
				file.free();
			});
		} catch {}
	}
}
/** UTC のマイクロ秒を Date にする */
function timestampToDate(microseconds) {
	const milliseconds = microseconds / 1000n;
	const floored = microseconds % 1000n < 0n ? milliseconds - 1n : milliseconds;
	return new Date(Number(floored));
}
/** 読み取りの対象の大きさを返す */
function sourceSize(source) {
	if (source instanceof Blob) return source.size;
	return source.byteLength;
}
/** 読み取りの対象の、指定した範囲を返す */
async function readSourceRange(source, start, end, signal) {
	signal?.throwIfAborted();
	if (source instanceof Blob) {
		const buffer = await source.slice(start, end).arrayBuffer();
		signal?.throwIfAborted();
		return new Uint8Array(buffer);
	}
	if (source instanceof Uint8Array) return source.subarray(start, end);
	return new Uint8Array(source, start, end - start);
}
/** 読み取りの対象の全体を返す */
async function readSourceAll(source, maxBytes, signal) {
	const size = sourceSize(source);
	if (size > maxBytes) throw new ParquetReadError("tooLarge", `file size limit exceeded: size=${size}, limit=${maxBytes}`);
	signal?.throwIfAborted();
	if (source instanceof Blob) {
		const buffer = await source.arrayBuffer();
		signal?.throwIfAborted();
		return new Uint8Array(buffer);
	}
	if (source instanceof Uint8Array) return source;
	return new Uint8Array(source);
}
/** 4 バイトが Parquet の Magic Bytes かどうかを返す */
function isMagic(bytes) {
	return bytes.length === 4 && bytes[0] === 80 && bytes[1] === 65 && bytes[2] === 82 && bytes[3] === 49;
}
/** 数値の上限を検証する */
function normalizeLimit(value, fallback, name) {
	if (value === void 0) return fallback;
	if (!Number.isSafeInteger(value) || value < 0 || value > MAX_WASM_USIZE) throw new RangeError(`invalid ${name}: expected a non-negative integer within ${MAX_WASM_USIZE}, actual=${value}`);
	return value;
}
/** 読み出すカラムを決める */
function selectColumns(footer, requested) {
	if (requested === void 0) {
		const unsupported = footer.columns.find((column) => column.type === "variant");
		if (unsupported !== void 0) throw new ParquetReadError("unsupportedColumn", `variant column is not supported: name=${unsupported.name}`);
		return footer.columns.filter(isReadableColumn);
	}
	const selected = [];
	for (const name of requested) {
		const info = footer.columns.find((column) => column.name === name);
		if (info === void 0) throw new ParquetReadError("unknownColumn", `column is unknown: name=${name}`);
		if (!isReadableColumn(info)) throw new ParquetReadError("unsupportedColumn", `variant column is not supported: name=${info.name}`);
		if (!selected.some((column) => column.name === info.name)) selected.push(info);
	}
	return selected;
}
/** 指定した VARIANT のカラムを読み出す */
async function readParquetVariants(source, options) {
	if (options.columns.length === 0) throw new ParquetReadError("invalid", "columns must not be empty");
	const footer = await readParquetFooter(source, options);
	const selected = [];
	for (const name of options.columns) {
		const info = footer.columns.find((column) => column.name === name);
		if (info === void 0) throw new ParquetReadError("unknownColumn", `column is unknown: name=${name}`);
		if (info.type !== "variant") throw new ParquetReadError("invalid", `column is not variant: name=${name}, type=${info.type}`);
		if (!selected.some((column) => column.name === name)) selected.push(info);
	}
	const maxRows = normalizeLimit(options.maxRows, DEFAULT_MAX_ROWS, "maxRows");
	const maxDecodedBytes = normalizeLimit(options.maxDecodedBytes, DEFAULT_MAX_DECODED_BYTES, "maxDecodedBytes");
	const maxPageBytes = normalizeLimit(options.maxPageBytes, DEFAULT_MAX_PAGE_BYTES, "maxPageBytes");
	const maxBytes = normalizeLimit(options.maxBytes, DEFAULT_MAX_BYTES, "maxBytes");
	const size = sourceSize(source);
	if (size > maxBytes) throw new ParquetReadError("tooLarge", `file size limit exceeded: size=${size}, limit=${maxBytes}`);
	const bytes = await readSourceAll(source, maxBytes, options.signal);
	await ensurePackagedWasm();
	let file;
	try {
		file = callInitializedWasm(() => new ParquetFile(bytes));
	} catch (error) {
		throw mapWasmError(error);
	}
	try {
		const names = selected.map((column) => column.name);
		callInitializedWasm(() => {
			file.read(names, maxRows, maxDecodedBytes, maxPageBytes);
		});
		const readRows = file.readRows();
		const truncated = file.truncated();
		const columns = [];
		for (const [index, info] of selected.entries()) columns.push({
			name: info.name,
			type: "variant",
			values: callInitializedWasm(() => file.takeVariantJson(index))
		});
		return {
			numRows: readRows,
			columns,
			truncated
		};
	} catch (error) {
		throw mapWasmError(error);
	} finally {
		try {
			callInitializedWasm(() => {
				file.free();
			});
		} catch {}
	}
}
/** カラムの情報が、値として読み出せる型かどうかを返す */
function isReadableColumn(column) {
	return column.type !== "variant";
}
/** 列の値を、型ごとの関数で取り出す */
function readColumnData(file, info, index) {
	const validity = callInitializedWasm(() => file.takeColumnValidity(index));
	const common = {
		name: info.name,
		...validity === void 0 ? {} : { validity }
	};
	switch (info.type) {
		case "boolean": return {
			...common,
			type: "boolean",
			values: callInitializedWasm(() => file.takeColumnBoolean(index))
		};
		case "int32": return {
			...common,
			type: "int32",
			values: callInitializedWasm(() => file.takeColumnInt32(index))
		};
		case "int64": return {
			...common,
			type: "int64",
			values: callInitializedWasm(() => file.takeColumnInt64(index))
		};
		case "float32": return {
			...common,
			type: "float32",
			values: callInitializedWasm(() => file.takeColumnFloat32(index))
		};
		case "float64": return {
			...common,
			type: "float64",
			values: callInitializedWasm(() => file.takeColumnFloat64(index))
		};
		case "string": return {
			...common,
			type: "string",
			values: callInitializedWasm(() => file.takeColumnString(index))
		};
		case "timestamp": return {
			...common,
			type: "timestamp",
			values: callInitializedWasm(() => file.takeColumnTimestamp(index))
		};
		case "binary": {
			const data = callInitializedWasm(() => file.takeColumnBinary(index));
			const lengths = callInitializedWasm(() => file.takeColumnBinaryLengths(index));
			return {
				...common,
				type: "binary",
				values: splitBinary(data, lengths)
			};
		}
	}
}
/** 連結されたバイト列を、値ごとの長さに従って切り分ける */
function splitBinary(data, lengths) {
	const values = [];
	let offset = 0;
	for (const length of lengths) {
		const end = offset + length;
		if (end > data.length) throw new ParquetReadError("invalid", `binary lengths exceed the data: offset=${offset}, length=${length}, dataLength=${data.length}`);
		values.push(data.subarray(offset, end));
		offset = end;
	}
	if (offset !== data.length) throw new ParquetReadError("invalid", `binary lengths do not match the data: consumed=${offset}, dataLength=${data.length}`);
	return values;
}
/** Footer の JSON を検証して返す */
function parseFooterJson(text) {
	const value = JSON.parse(text);
	if (!isRecord(value)) throw new ParquetReadError("invalid", "footer is not a JSON object");
	const numRowsText = value["numRows"];
	if (typeof numRowsText !== "string") throw new ParquetReadError("invalid", "footer numRows is not a string");
	const totalRows = Number(numRowsText);
	if (!Number.isSafeInteger(totalRows) || totalRows < 0) throw new ParquetReadError("tooLarge", `footer numRows is not a safe integer: value=${numRowsText}`);
	const { numRowGroups } = value;
	if (typeof numRowGroups !== "number" || !Number.isSafeInteger(numRowGroups) || numRowGroups < 0) throw new ParquetReadError("invalid", "footer numRowGroups is not a safe integer");
	const rowGroupRowsValue = value["rowGroupRows"];
	if (!Array.isArray(rowGroupRowsValue)) throw new ParquetReadError("invalid", "footer rowGroupRows is not an array");
	const rowGroupRows = [];
	for (const rowGroupRowsText of rowGroupRowsValue) {
		if (typeof rowGroupRowsText !== "string") throw new ParquetReadError("invalid", "footer rowGroupRows is not a string array");
		const rowGroupRowsCount = Number(rowGroupRowsText);
		if (!Number.isSafeInteger(rowGroupRowsCount) || rowGroupRowsCount < 0) throw new ParquetReadError("invalid", "footer rowGroupRows is not a safe integer");
		rowGroupRows.push(rowGroupRowsCount);
	}
	const rowGroupOffsetsValue = value["rowGroupOffsets"];
	if (!Array.isArray(rowGroupOffsetsValue)) throw new ParquetReadError("invalid", "footer rowGroupOffsets is not an array");
	const rowGroupOffsets = [];
	for (const rowGroupOffsetText of rowGroupOffsetsValue) {
		if (typeof rowGroupOffsetText !== "string") throw new ParquetReadError("invalid", "footer rowGroupOffsets is not a string array");
		const rowGroupOffset = Number(rowGroupOffsetText);
		if (!Number.isSafeInteger(rowGroupOffset) || rowGroupOffset < 0) throw new ParquetReadError("invalid", "footer rowGroupOffsets is not a safe integer");
		rowGroupOffsets.push(rowGroupOffset);
	}
	const { footerBytes } = value;
	if (typeof footerBytes !== "number" || !Number.isSafeInteger(footerBytes) || footerBytes < 0) throw new ParquetReadError("invalid", "footer footerBytes is not a safe integer");
	const columnsValue = value["columns"];
	if (!Array.isArray(columnsValue)) throw new ParquetReadError("invalid", "footer columns is not an array");
	const columns = [];
	for (const columnValue of columnsValue) {
		if (!isRecord(columnValue)) throw new ParquetReadError("invalid", "footer column is not an object");
		const { name } = columnValue;
		if (typeof name !== "string") throw new ParquetReadError("invalid", "footer column name is not a string");
		const typeValue = columnValue["type"];
		if (typeof typeValue !== "string") throw new ParquetReadError("invalid", "footer column type is not a string");
		const { nullable } = columnValue;
		if (typeof nullable !== "boolean") throw new ParquetReadError("invalid", "footer column nullable is not a boolean");
		columns.push({
			name,
			type: parseColumnType(typeValue),
			nullable,
			statistics: parseColumnStatistics(columnValue)
		});
	}
	return {
		numRows: totalRows,
		numRowGroups,
		rowGroupRows,
		rowGroupOffsets,
		footerBytes,
		columns
	};
}
/** Footer のカラムの統計情報を読む。統計情報を持たないカラムでは `undefined` を返す */
function parseColumnStatistics(value) {
	const { compressedBytes } = value;
	if (compressedBytes === void 0) return;
	const { numValues, nullCount } = value;
	return {
		compressedBytes: parseSizeText(compressedBytes, "compressedBytes"),
		numValues: parseSizeText(numValues, "numValues"),
		nullCount: parseOptionalCount(nullCount, "nullCount"),
		minValue: parseHexBytes(value["minValue"], "minValue"),
		maxValue: parseHexBytes(value["maxValue"], "maxValue")
	};
}
/** Footer の中で省略できる、0 以上の整数を読む。null の場合は `undefined` を返す */
function parseOptionalCount(value, name) {
	if (value === null || value === void 0) return;
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new ParquetReadError("invalid", `footer ${name} is not a non-negative integer`);
	return value;
}
/** Footer の中で文字列になった、0 以上の安全な整数を読む */
function parseSizeText(value, name) {
	if (typeof value !== "string") throw new ParquetReadError("invalid", `footer ${name} is not a string`);
	const number = Number(value);
	if (!Number.isSafeInteger(number) || number < 0) throw new ParquetReadError("tooLarge", `footer ${name} is not a safe integer: value=${value}`);
	return number;
}
/** 16 進数の文字列をバイト列にする。null の場合は `undefined` を返す */
function parseHexBytes(value, name) {
	if (value === null || value === void 0) return;
	if (typeof value !== "string" || value.length % 2 !== 0 || !/^[0-9a-f]*$/u.test(value)) throw new ParquetReadError("invalid", `footer ${name} is not a hexadecimal string`);
	const bytes = new Uint8Array(value.length / 2);
	for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
	return bytes;
}
/** JSON のオブジェクトかどうかを返す */
function isRecord(value) {
	return typeof value === "object" && value !== null;
}
/** データ型の名前を、公開する型にする */
function parseColumnType(value) {
	switch (value) {
		case "boolean":
		case "int32":
		case "int64":
		case "float32":
		case "float64":
		case "binary":
		case "string":
		case "timestamp":
		case "variant": return value;
		default: throw new ParquetReadError("unsupported", `unsupported column type: type=${value}`);
	}
}
/** Wasm のエラーを、判別可能なエラーにする */
function mapWasmError(error) {
	if (error instanceof ParquetReadError) return error;
	const message = error instanceof Error ? error.message : String(error);
	if (message.startsWith("unsupported parquet file:")) return new ParquetReadError("unsupported", message, { cause: error });
	if (message.startsWith("invalid parquet file:")) return new ParquetReadError("invalid", message, { cause: error });
	if (message.startsWith("footer size limit exceeded:") || message.startsWith("page is too large:") || message.startsWith("decoded bytes limit exceeded:") || message.startsWith("row group has too many rows:")) return new ParquetReadError("tooLarge", message, { cause: error });
	if (message.startsWith("column is unknown:")) return new ParquetReadError("unknownColumn", message, { cause: error });
	if (message.startsWith("unexpected column type:")) return new ParquetReadError("unsupportedColumn", message, { cause: error });
	return new ParquetReadError("invalid", message, { cause: error });
}
// src/iceberg/encode.ts
/** Iceberg v3 以外のメタデータを読んだときに、Rust が返すメッセージの先頭 */
const UNSUPPORTED_VERSION_PREFIX = "unsupported iceberg format version: expected=3, actual=";
/** Iceberg v3 以外のメタデータを読んだ */
var UnsupportedFormatError = class extends Error {
	constructor(actual) {
		super(`${UNSUPPORTED_VERSION_PREFIX}${String(actual)}`);
		this.name = "UnsupportedFormatError";
	}
};
/** 型付きのカラムに加え、JSON 全体が入る VARIANT カラムの定義を渡す */
function fieldsForJson(schema) {
	const fields = jsonColumnsOf(schema).map(({ name, type, nullable }) => ({
		name,
		type: type === "timestampRfc3339" || type === "timestampUnixSeconds" || type === "timestampUnixMilliseconds" ? "timestamp" : type,
		nullable
	}));
	fields.push({
		name: schema.payload,
		type: "variant",
		nullable: false
	});
	return fields;
}
/** 0 でない安全な整数のスナップショット ID を作る */
function randomSnapshotId() {
	const values = crypto.getRandomValues(/* @__PURE__ */ new Uint32Array(2));
	const high = (values[0] ?? 0) % 2 ** 21;
	const low = values[1] ?? 0;
	return high * 2 ** 32 + low || 1;
}
/** Rust が検出した形式の非対応を、ストアの公開エラー型へ戻す */
function callIceberg(body) {
	try {
		return callInitializedWasm(body);
	} catch (error) {
		if (error instanceof Error && error.message.startsWith(UNSUPPORTED_VERSION_PREFIX)) throw new UnsupportedFormatError(error.message.slice(55));
		throw error;
	}
}
/** カタログにある定義と、登録する Parquet のカラム定義を照合する */
async function matchesIcebergSchema(record, fields) {
	await ensurePackagedWasm();
	const metadata = new TextDecoder().decode(record.metadataBytes);
	const definitions = JSON.stringify(fields);
	return callIceberg(() => icebergSchemaMatches(metadata, definitions));
}
/** Iceberg v3 の生成を 1 回で依頼し、公開前に Wasm の作業領域を解放する */
async function encodeIcebergSnapshot(options) {
	await ensurePackagedWasm();
	const snapshotId = randomSnapshotId();
	const decoder = new TextDecoder();
	const request = {
		storePath: `opfs://${options.directory}`,
		table: options.table,
		tableUuid: options.previous === void 0 ? options.tableUuid ?? crypto.randomUUID() : void 0,
		fields: options.fields,
		version: options.version,
		timestampMs: Date.now(),
		snapshotId,
		operation: options.operation,
		files: [...options.files, ...options.deletedFiles ?? []],
		deleteFiles: options.deleteFiles,
		previousManifests: options.previous?.manifestsJson ?? "[]",
		properties: JSON.stringify(options.properties ?? {}),
		nextRowId: options.nextRowId?.toString(),
		previousMetadata: options.previous === void 0 ? void 0 : decoder.decode(options.previous.metadataBytes),
		retainedVersions: options.retained?.map((record) => ({
			metadata: decoder.decode(record.metadataBytes),
			metadataPath: record.metadataPath,
			manifestListPath: record.manifestListPath
		})),
		replaced: options.replaced === void 0 ? void 0 : {
			fileCount: options.replaced.fileCount,
			rowCount: options.replaced.rowCount.toString(),
			fileSize: options.replaced.fileSize.toString()
		}
	};
	const json = JSON.stringify(request);
	const markers = crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(32));
	return callIceberg(() => {
		const artifacts = icebergSnapshot(json, markers);
		try {
			const [tablePath, metadataPath, manifestListPath, manifestPath] = artifacts.paths();
			if (tablePath === void 0 || metadataPath === void 0 || manifestListPath === void 0 || manifestPath === void 0) throw new Error("iceberg snapshot has missing artifact paths");
			return {
				tablePath,
				metadataPath,
				manifestListPath,
				manifestPath,
				metadataBytes: artifacts.takeMetadata(),
				manifestListBytes: artifacts.takeManifestList(),
				manifestBytes: artifacts.takeManifest(),
				deleteManifestPath: artifacts.deleteManifestPath(),
				deleteManifestBytes: artifacts.takeDeleteManifest(),
				fileOrigins: artifacts.takeFileOrigins(),
				manifestEntriesJson: artifacts.manifests(),
				manifestPaths: artifacts.manifestPaths()
			};
		} finally {
			artifacts.free();
		}
	});
}
/** Wasm が返した、残るファイル 1 つの来歴を読む */
function originOf(origins, index) {
	const offset = index * 3;
	const firstRowId = origins[offset];
	const addedSnapshotId = Number(origins[offset + 1]);
	const dataSequenceNumber = Number(origins[offset + 2]);
	if (firstRowId === void 0 || firstRowId < 0n || !Number.isSafeInteger(addedSnapshotId) || !Number.isSafeInteger(dataSequenceNumber)) throw new Error(`invalid iceberg file lineage: index=${index}`);
	return {
		firstRowId,
		addedSnapshotId,
		dataSequenceNumber
	};
}
// src/iceberg/export.ts
/** Footer のキャッシュの上限。データファイルは書き換えないため、読んだ結果を使い回せる */
const FOOTER_CACHE_LIMIT = 4096;
/** 読み込んだ Footer。キーは OPFS 上の場所と、ファイルのバイト数である */
const footerCache = /* @__PURE__ */ new Map();
/**
* データファイルの Footer を読む
*
* データファイルは書き換えないため、一度読んだ Footer を使い回す。同じ場所に別の
* ファイルが書かれる可能性に備えて、バイト数もキーに含める。
*/
async function footerOf(directory, relativePath, file) {
	const key = `${directory}/${relativePath}/${file.size}`;
	const cached = footerCache.get(key);
	if (cached !== void 0) return cached;
	const footer = await readParquetFooter(file);
	if (footerCache.size >= FOOTER_CACHE_LIMIT) {
		const oldest = footerCache.keys().next().value;
		if (oldest !== void 0) footerCache.delete(oldest);
	}
	footerCache.set(key, footer);
	return footer;
}
/** Footer のカラムの統計を、Iceberg の field ID ごとの統計にする */
function columnStatisticsOf(footer, fields) {
	const fieldIds = new Map(fields.map((field, index) => [field.name, index + 1]));
	const columnSizes = /* @__PURE__ */ new Map();
	const valueCounts = /* @__PURE__ */ new Map();
	const nullValueCounts = /* @__PURE__ */ new Map();
	const lowerBounds = /* @__PURE__ */ new Map();
	const upperBounds = /* @__PURE__ */ new Map();
	for (const column of footer.columns) {
		const id = fieldIds.get(column.name);
		const { statistics } = column;
		if (id !== void 0 && statistics !== void 0) {
			columnSizes.set(id, BigInt(statistics.compressedBytes));
			valueCounts.set(id, BigInt(statistics.numValues));
			if (statistics.nullCount !== void 0) nullValueCounts.set(id, BigInt(statistics.nullCount));
			if (statistics.minValue !== void 0) lowerBounds.set(id, statistics.minValue);
			if (statistics.maxValue !== void 0) upperBounds.set(id, statistics.maxValue);
		}
	}
	if (columnSizes.size === 0) return;
	return {
		columnSizes,
		valueCounts,
		nullValueCounts,
		lowerBounds,
		upperBounds
	};
}
/** カタログから既存ファイルの情報を復元する */
function previousFilesOf(record) {
	const files = /* @__PURE__ */ new Map();
	for (const file of record.dataFiles) if (file.addedSnapshotId !== void 0 && file.dataSequenceNumber !== void 0) files.set(file.relativePath, {
		addedSnapshotId: file.addedSnapshotId,
		dataSequenceNumber: file.dataSequenceNumber,
		recordCount: BigInt(file.recordCount),
		...file.firstRowId === void 0 ? {} : { firstRowId: BigInt(file.firstRowId) },
		...file.statistics === void 0 ? {} : { statistics: fromCatalogStatistics(file.statistics) },
		...file.splitOffsets === void 0 ? {} : { splitOffsets: file.splitOffsets }
	});
	return files;
}
/** 既存ファイルまたは書き直したファイルの、Iceberg の行リネージ情報を作る */
function lineageFieldsOf(rewritten, origin, version) {
	if (rewritten !== void 0) return {
		addedSnapshotId: version,
		dataSequenceNumber: rewritten.dataSequenceNumber,
		firstRowId: rewritten.firstRowId.toString(),
		rewritten: true
	};
	if (origin === void 0) return {};
	return {
		addedSnapshotId: origin.addedSnapshotId,
		dataSequenceNumber: origin.dataSequenceNumber,
		...origin.firstRowId === void 0 ? {} : { firstRowId: origin.firstRowId.toString() }
	};
}
async function collectFiles(options) {
	const segments = options.snapshot.segments.filter((segment) => segment.table === options.table).toSorted((left, right) => {
		if (left.sequence < right.sequence) return -1;
		if (left.sequence > right.sequence) return 1;
		return 0;
	});
	const previousFiles = options.previous === void 0 ? options.previousFiles : previousFilesOf(options.previous);
	const files = [];
	for (const segment of segments) {
		const file = await options.snapshot.getFile(segment);
		const origin = previousFiles?.get(segment.path);
		const rewritten = options.rewrittenFiles?.get(segment.path);
		let footer;
		let splitOffsets = origin?.splitOffsets;
		if (splitOffsets === void 0) {
			footer = await footerOf(options.directory, segment.path, file);
			splitOffsets = footer.rowGroupOffsets.map(String);
		}
		let recordCount;
		let statistics;
		if (origin?.recordCount !== void 0 && origin.statistics !== void 0) ({recordCount, statistics} = origin);
		else {
			footer ??= await footerOf(options.directory, segment.path, file);
			recordCount = segment.rows ?? BigInt(footer.numRows);
			statistics = columnStatisticsOf(footer, options.fields);
		}
		files.push({
			file,
			segment,
			recordCount,
			statistics,
			splitOffsets,
			wire: {
				relativePath: segment.path,
				sizeInBytes: segment.bytes.toString(),
				recordCount: recordCount.toString(),
				...statistics === void 0 ? {} : { statistics: toCatalogStatistics(statistics) },
				...splitOffsets.length === 0 ? {} : { splitOffsets },
				...lineageFieldsOf(rewritten, origin, options.version ?? 1)
			}
		});
	}
	return files;
}
/** 確定済みの Parquet から Iceberg の公開用ファイルを生成する */
async function buildIcebergFromFields(options) {
	const { deleteFiles: buildDeleteFiles, ...encodeOptions } = options;
	const entries = await collectFiles(options);
	const version = options.version ?? 1;
	const deletedFiles = (options.deletedFiles ?? []).flatMap((file) => {
		if (file.addedSnapshotId === void 0 || file.dataSequenceNumber === void 0) return [];
		return [{
			relativePath: file.relativePath,
			sizeInBytes: file.sizeInBytes,
			recordCount: file.recordCount,
			...file.firstRowId === void 0 ? {} : { firstRowId: file.firstRowId },
			...file.statistics === void 0 ? {} : { statistics: file.statistics },
			addedSnapshotId: file.addedSnapshotId,
			dataSequenceNumber: file.dataSequenceNumber,
			deleted: true
		}];
	});
	const { fileOrigins, deleteManifestPath, deleteManifestBytes, ...artifacts } = await encodeIcebergSnapshot({
		...encodeOptions,
		files: entries.map((entry) => entry.wire),
		deletedFiles,
		...buildDeleteFiles === void 0 ? {} : { deleteFiles: buildDeleteFiles.map((file) => ({
			relativePath: file.puffinRelativePath,
			sizeInBytes: file.puffinSizeInBytes,
			referencedDataFile: file.referencedDataFile,
			contentOffset: file.contentOffset,
			contentSizeInBytes: file.contentSizeInBytes,
			cardinality: file.cardinality,
			partitionStartMs: String(file.partitionStartMs),
			...file.newlyAdded === true ? {} : {
				addedSnapshotId: file.addedSnapshotId?.toString(),
				dataSequenceNumber: file.dataSequenceNumber?.toString()
			}
		})) },
		version,
		operation: options.operation ?? "append",
		...options.deleted === void 0 ? {} : { replaced: options.deleted }
	});
	const dataFiles = entries.map(({ wire, segment, file, recordCount, statistics, splitOffsets }, index) => {
		const origin = originOf(fileOrigins, index);
		return {
			path: `opfs://${options.directory}/${wire.relativePath}`,
			relativePath: wire.relativePath,
			sizeInBytes: segment.bytes,
			recordCount,
			firstRowId: origin.firstRowId,
			partitionStartMs: segment.partitionStartMs,
			partitionMs: segment.partitionMs,
			file,
			statistics,
			splitOffsets,
			status: origin.dataSequenceNumber === version ? "added" : "existing",
			addedSnapshotId: origin.addedSnapshotId,
			dataSequenceNumber: origin.dataSequenceNumber
		};
	});
	return {
		...artifacts,
		version,
		dataFiles,
		...options.previous === void 0 ? {} : {
			previousManifestsJson: options.previous.manifestsJson,
			previousManifestBytes: options.previous.manifestBytesByPath
		},
		...deleteManifestPath === void 0 ? {} : { deleteManifestPath },
		...deleteManifestBytes === void 0 ? {} : { deleteManifestBytes },
		...buildDeleteFiles === void 0 ? {} : { deleteFiles: buildDeleteFiles }
	};
}
/** 現行版からパーティションを除き、Parquet を開かずに公開用の新しい版を作る */
async function buildDeleteSnapshot(record, removedPaths, retained = []) {
	const remaining = record.dataFiles.filter((file) => !removedPaths.has(file.relativePath));
	if (removedPaths.size === 0 || record.dataFiles.length - remaining.length !== removedPaths.size) throw new Error(`delete snapshot must remove files from the current table: table=${record.table}`);
	const prefix = "opfs://";
	const suffix = `/tables/${record.table}`;
	if (!record.tablePath.startsWith(prefix) || !record.tablePath.endsWith(suffix)) throw new Error(`invalid iceberg catalog table path: path=${record.tablePath}`);
	const directory = record.tablePath.slice(7, record.tablePath.length - suffix.length);
	if (directory === "") throw new Error(`invalid iceberg catalog table path: path=${record.tablePath}`);
	const version = record.version + 1;
	const deleteFiles = (record.deleteFiles ?? []).filter((file) => !removedPaths.has(file.referencedDataFile));
	const { fileOrigins, deleteManifestPath, deleteManifestBytes, ...artifacts } = await encodeIcebergSnapshot({
		retained,
		directory,
		table: record.table,
		previous: record,
		version,
		operation: "delete",
		...deleteFiles.length === 0 ? {} : { deleteFiles: deleteFiles.map((file) => ({
			relativePath: file.puffinRelativePath,
			sizeInBytes: file.puffinSizeInBytes,
			referencedDataFile: file.referencedDataFile,
			contentOffset: file.contentOffset,
			contentSizeInBytes: file.contentSizeInBytes,
			cardinality: file.cardinality,
			partitionStartMs: String(file.partitionStartMs),
			...file.newlyAdded === true ? {} : {
				addedSnapshotId: file.addedSnapshotId?.toString(),
				dataSequenceNumber: file.dataSequenceNumber?.toString()
			}
		})) },
		files: record.dataFiles.map((file) => ({
			...file,
			deleted: removedPaths.has(file.relativePath)
		}))
	});
	const dataFiles = remaining.map((file, index) => liveCatalogFileOf(file, originOf(fileOrigins, index)));
	const manifestBytesByPath = {
		[artifacts.manifestPath]: artifacts.manifestBytes,
		...deleteManifestPath === void 0 || deleteManifestBytes === void 0 ? {} : { [deleteManifestPath]: deleteManifestBytes }
	};
	return {
		...artifacts,
		table: record.table,
		version,
		dataFiles,
		manifestsJson: artifacts.manifestEntriesJson,
		manifestBytesByPath,
		...deleteManifestPath === void 0 ? {} : { deleteManifestPath },
		...deleteManifestBytes === void 0 ? {} : { deleteManifestBytes },
		...deleteFiles.length === 0 ? {} : { deleteFiles }
	};
}
/** スカラーカラムのテーブルから Iceberg v3 のメタデータを組み立てる */
function buildIcebergTable(options) {
	return buildIcebergFromFields({
		...options,
		fields: fieldsOf(options.schema)
	});
}
/** JSON テーブルから Iceberg v3 のメタデータを組み立てる */
function buildIcebergJsonTable(options) {
	return buildIcebergFromFields({
		...options,
		fields: fieldsForJson(options.jsonSchema)
	});
}
/** 削除した版に残るファイルを、新しい来歴でカタログの形に組み直す */
function liveCatalogFileOf(file, origin) {
	return {
		path: file.path,
		relativePath: file.relativePath,
		sizeInBytes: file.sizeInBytes,
		recordCount: file.recordCount,
		firstRowId: origin.firstRowId.toString(),
		...file.partitionStartMs === void 0 ? {} : { partitionStartMs: file.partitionStartMs },
		...file.partitionMs === void 0 ? {} : { partitionMs: file.partitionMs },
		...file.statistics === void 0 ? {} : { statistics: file.statistics },
		...file.splitOffsets === void 0 ? {} : { splitOffsets: file.splitOffsets },
		addedSnapshotId: origin.addedSnapshotId,
		dataSequenceNumber: origin.dataSequenceNumber
	};
}
/** OPFS にファイルを書く */
async function writeIcebergFile(storeDirectory, relativePath, bytes) {
	const parts = [storeDirectory, ...relativePath.split("/")];
	const name = parts.pop();
	if (name === void 0) throw new Error(`invalid path: path=${JSON.stringify(relativePath)}`);
	let directory = await navigator.storage.getDirectory();
	for (const part of parts) directory = await directory.getDirectoryHandle(part, { create: true });
	const stream = await (await directory.getFileHandle(name, { create: true })).createWritable({ keepExistingData: false });
	const data = new Uint8Array(bytes.byteLength);
	data.set(bytes);
	await stream.write(data);
	await stream.close();
}
/** OPFS からファイルを読む */
async function readIcebergFile(storeDirectory, relativePath) {
	const parts = [storeDirectory, ...relativePath.split("/")];
	const name = parts.pop();
	if (name === void 0) throw new Error(`invalid path: path=${JSON.stringify(relativePath)}`);
	let directory = await navigator.storage.getDirectory();
	for (const part of parts) directory = await directory.getDirectoryHandle(part);
	const file = await (await directory.getFileHandle(name)).getFile();
	return new Uint8Array(await file.arrayBuffer());
}
/** パスの最後の要素をファイル名として返す */
function fileNameOf(path) {
	const name = path.split("/").at(-1);
	if (name === void 0 || name === "") throw new Error(`invalid path: path=${JSON.stringify(path)}`);
	return name;
}
/**
* セグメントの行数を、Parquet の Footer から読む
*
* エンジンが行数を持たないセグメント (再起動の復旧で読み込んだもの) に使う。
*/
async function readRecordCountOf(storeDirectory, segment) {
	const footer = await readParquetFooter(await readStoreFile(storeDirectory, segment.path));
	return BigInt(footer.numRows);
}
/** OPFS からファイルを読む */
async function readStoreFile(storeDirectory, relativePath) {
	const parts = [storeDirectory, ...relativePath.split("/")];
	const name = parts.pop();
	if (name === void 0) throw new Error(`invalid path: path=${JSON.stringify(relativePath)}`);
	let directory = await navigator.storage.getDirectory();
	for (const part of parts) directory = await directory.getDirectoryHandle(part);
	return await (await directory.getFileHandle(name)).getFile();
}
/** Iceberg のメタデータを OPFS に書き出す */
async function writeIcebergTable(storeDirectory, table) {
	const tableName = table.tablePath.split("/").at(-1);
	if (tableName === void 0 || tableName === "") throw new Error(`invalid table path: path=${JSON.stringify(table.tablePath)}`);
	const directory = `tables/${tableName}/metadata`;
	await writeIcebergFile(storeDirectory, `${directory}/${fileNameOf(table.manifestPath)}`, table.manifestBytes);
	await writeIcebergFile(storeDirectory, `${directory}/${fileNameOf(table.manifestListPath)}`, table.manifestListBytes);
	if (table.deleteManifestPath !== void 0 && table.deleteManifestBytes !== void 0) await writeIcebergFile(storeDirectory, `${directory}/${fileNameOf(table.deleteManifestPath)}`, table.deleteManifestBytes);
	await writeIcebergFile(storeDirectory, `${directory}/${fileNameOf(table.metadataPath)}`, table.metadataBytes);
	await writeIcebergFile(storeDirectory, `${directory}/version-hint.text`, new TextEncoder().encode(`${table.version}`));
}
/** スナップショットのセグメントから Iceberg のテーブルメタデータを OPFS に書き出す */
async function exportIceberg(options) {
	const table = await buildIcebergTable(options);
	await writeIcebergTable(options.directory, table);
	return {
		tablePath: table.tablePath,
		version: table.version,
		files: [
			table.metadataPath,
			table.manifestListPath,
			table.manifestPath,
			...table.deleteManifestPath === void 0 ? [] : [table.deleteManifestPath],
			...(table.deleteFiles ?? []).map((file) => `opfs://${file.puffinRelativePath}`),
			...table.dataFiles.map((file) => file.path)
		]
	};
}
export { fromCatalogStatistics as A, ensureRewritableDefaults as B, timestampToDate as C, buildDeletionVectors as D, initWasm as E, jsonColumnsOf as F, transferablesOf as H, jsonShreddedKeysOf as I, RowBuffer as L, toIcebergCatalogRecord as M, ake_wasm_bg_default as N, verifyDeletionVector as O, JsonTable as P, columnsFromBatch as R, readParquetVariants as S, callInitializedWasm as T, validateName as U, fieldsOf as V, isUnsupportedParquetColumnError as _, exportIceberg as a, readParquetColumns as b, writeIcebergFile as c, fieldsForJson as d, matchesIcebergSchema as f, isUnknownParquetColumnError as g, isTooLargeParquetError as h, buildIcebergTable as i, lastUpdatedMsOf as j, IcebergCatalog as k, writeIcebergTable as l, isInvalidParquetError as m, buildIcebergFromFields as n, readIcebergFile as o, ParquetReadError as p, buildIcebergJsonTable as r, readRecordCountOf as s, buildDeleteSnapshot as t, UnsupportedFormatError as u, isUnsupportedParquetError as v, ensurePackagedWasm as w, readParquetFooter as x, numRows as y, defaultsOf as z };
