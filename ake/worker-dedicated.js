// Dedicated-worker build (Ake 2026.1.0-canary.8, npm) for views where Web Locks never answer inside a SharedWorker.
// The page posts {__akeConnect:true} with a MessagePort; the shim turns it into the "connect" event the worker expects.
self.addEventListener("message", function first(e) { if (!e.data || !e.data.__akeConnect) return; self.removeEventListener("message", first); self.dispatchEvent(new MessageEvent("connect", { ports: [e.ports[0]] })); });
// src/encryption/aes_gcm.ts
const IV_BYTES = 12;
/** 呼び出し側が保持する生の鍵を、取り出せない鍵に変換する。入力のビューは保持しない */
function importEncryptionKey(bytes) {
	if (!(bytes instanceof Uint8Array)) throw new TypeError(`encryption must be a Uint8Array: actual=${typeof bytes}`);
	if (bytes.byteLength !== 32) throw new RangeError(`encryption must be a 32-byte key: actual=${bytes.byteLength}`);
	const copy = new Uint8Array(bytes);
	try {
		return crypto.subtle.importKey("raw", copy, "AES-GCM", false, ["encrypt", "decrypt"]);
	} finally {
		copy.fill(0);
	}
}
/** 直接ワーカーへメッセージを送った場合も、保存後に復号できない鍵を受け付けない */
function validateEncryptionKey(key) {
	if (!(key instanceof CryptoKey) || key.type !== "secret" || key.extractable || key.algorithm.name !== "AES-GCM" || !("length" in key.algorithm) || key.algorithm.length !== 256 || !key.usages.includes("encrypt") || !key.usages.includes("decrypt")) throw new TypeError("invalid store encryption key: expected a non-extractable AES-GCM 256-bit key for encrypt and decrypt");
}
/** 暗号化のたびに新しい IV を作る。呼び出し側で長さなどを付けてから一度に結合する */
async function encrypt(key, additionalData, plain) {
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const encrypted = await crypto.subtle.encrypt({
		name: "AES-GCM",
		iv,
		additionalData,
		tagLength: 128
	}, key, plain);
	return [iv, new Uint8Array(encrypted)];
}
/** 追加認証データを含めた認証に成功したときだけ平文を返す */
async function decrypt(key, additionalData, sealed) {
	const iv = sealed.subarray(0, IV_BYTES);
	const plain = await crypto.subtle.decrypt({
		name: "AES-GCM",
		iv,
		additionalData,
		tagLength: 128
	}, key, sealed.subarray(IV_BYTES));
	return new Uint8Array(plain);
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
// src/partition.ts
/** 時間 transform の名前 */
const TIME_TRANSFORMS = [
	"hour",
	"day",
	"month"
];
/** transform のパラメータ (N) の上限 */
const MAX_TRANSFORM_PARAMETER = 0x7fffffff;
/** パーティションのフィールドの最大の数。Rust 側の `MAX_PARTITION_FIELDS` と同じ値である */
const MAX_PARTITION_FIELDS$1 = 32;
/** transform の名前から、パラメータを取り出すための正規表現 */
const TRANSFORM_PARAMETER_PATTERN = /^(?<transform>bucket)\[(?<parameter>[^[\]]+)\]$/u;
/**
* パーティションの指定を正規化する
*
* 省略した場合は受け付けた時刻の 1 時間ごとのパーティションになる。文字列は transform の
* 省略形として扱う。配列の場合は、並び順のまま複数フィールドの指定になる。
*/
function normalizePartition(partition) {
	if (partition === void 0) return [{ transform: "hour" }];
	const inputs = typeof partition === "string" || !Array.isArray(partition) ? [partition] : partition;
	if (inputs.length === 0) throw new RangeError("a partition spec requires at least one field");
	if (inputs.length > MAX_PARTITION_FIELDS$1) throw new RangeError(`a partition spec has too many fields: count=${inputs.length}`);
	return inputs.map((input) => normalizePartitionField(input));
}
/** パーティションの指定 1 つを正規化する */
function normalizePartitionField(input) {
	const definition = typeof input === "string" ? { transform: input } : input;
	if (!isPartitionTransform(definition.transform)) throw new RangeError(`unknown partition transform: transform=${String(definition.transform)}`);
	if (definition.column === void 0) return { transform: definition.transform };
	return {
		column: definition.column,
		transform: definition.transform
	};
}
/** 文字列を transform として解釈する。未知の名前の場合は undefined を返す */
function partitionTransformOf(value) {
	return isPartitionTransform(value) ? value : void 0;
}
/** 値が transform の名前かどうかを返す */
function isPartitionTransform(value) {
	if (typeof value !== "string") return false;
	if (value === "identity" || value === "void") return true;
	if (TIME_TRANSFORMS.some((transform) => transform === value)) return true;
	const match = TRANSFORM_PARAMETER_PATTERN.exec(value);
	if (match === null) return false;
	return isTransformParameter(match.groups?.["parameter"]);
}
/**
* transform のパラメータとして正しい文字列かどうかを返す
*
* 先頭に 0 を付けない 10 進表記であり、1 以上 32 bit の符号付き整数の最大値以下だけを
* 受け付ける。Rust 側の `PartitionTransform::from_name` と同じ規則である。
*/
function isTransformParameter(parameter) {
	if (parameter === void 0 || parameter === "") return false;
	if (!/^[0-9]+$/u.test(parameter) || parameter.length > 1 && parameter.startsWith("0")) return false;
	const value = Number(parameter);
	return Number.isSafeInteger(value) && value > 0 && value <= MAX_TRANSFORM_PARAMETER;
}
/** 2 つのパーティションの指定が同じかどうかを返す */
function isSamePartitionDefinition(left, right) {
	return left.length === right.length && left.every((field, index) => field.transform === right[index]?.transform && field.column === right[index]?.column);
}
// src/schema.ts
/** テーブルのカラムに割り当てられる Iceberg の field ID かを確かめる */
function isValidFieldId(value) {
	return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_FIELD_ID;
}
/**
* 公開済みと未公開のスキーマで、両方にあるカラムの ID が一致するかを確かめる
*
* どちらが新しくても、末尾追加なら共通部分と合成カラムの ID は変わらない。
*/
function compatibleFieldIds(left, right) {
	return left.partitionColumnId === right.partitionColumnId && left.fields.every((field, index) => {
		const other = right.fields[index];
		return other === void 0 || field.name === other.name && field.id === other.id;
	});
}
/** 登録時だけ、保存した定義の後ろに未採番のカラムを追加できる */
function registrationFieldsOf(fields, ids) {
	const count = ids.fields.length;
	return [...resolvedFieldsOf(fields.slice(0, count), ids), ...fields.slice(count)];
}
/** 登録後は全カラムの ID を必須にし、列数、順序、名前と明示された ID を照合する */
function resolvedFieldsOf(fields, ids) {
	if (ids.fields.length !== fields.length) throw new RangeError(`field id count does not match schema: expected=${ids.fields.length}, actual=${fields.length}`);
	return fields.map((field, index) => {
		const stored = ids.fields[index];
		if (stored?.name !== field.name) throw new RangeError(`column name mismatch: index=${index}, expected=${stored?.name}, actual=${field.name}`);
		if (field.id !== void 0 && stored.id !== field.id) throw new RangeError(`field id does not match column: name=${field.name}, expected=${stored.id}, actual=${field.id}`);
		return {
			...field,
			id: stored.id
		};
	});
}
/** テーブル名・ディレクトリ名として使える名前の形式 */
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;
/**
* プロトタイプを持たない、既定値の対応を作る
*
* `__proto__`、`toString`、`constructor` と同名のカラムを既定値として持てるようにする。
* 通常のオブジェクトでは `__proto__` への代入がプロトタイプの変更として扱われ、
* `toString` などの継承したプロパティが既定値として見えてしまう。
*/
function defaultsRecord() {
	return Object.create(null);
}
/**
* 既定値の対応に、指定したカラムの既定値があるかどうかを返す
*
* 既定値の対応はプロトタイプを持たないオブジェクトで作るが、ワーカーを経由した値や
* 呼び出し側が渡した値は、プロトタイプを持つ通常のオブジェクトであることがある。
* `toString` や `constructor` などの継承したプロパティを既定値と取り違えないよう、
* 自身のプロパティだけを見る。
*/
function hasDefaultValue(defaults, name) {
	return Object.hasOwn(defaults, name) && defaults[name] !== void 0;
}
/**
* 既定値の対応を 1 つにまとめる
*
* `override` の値が `base` の値より優先する。`base` と `override` のどちらも、
* すべてのカラム名を自身のプロパティとして持つ必要はない。
*/
function mergeDefaults(base, override) {
	const values = defaultsRecord();
	for (const source of [base, override]) for (const [name, value] of Object.entries(source)) values[name] = value;
	return values;
}
const MAX_FIELD_ID = 0x7fffff37;
/**
* テーブル名・ディレクトリ名として使える名前かどうかを検証する
*
* どのストレージでもそのままファイル名として使えるように、
* 1 文字以上 64 文字以下の ASCII 英数字・`_`・`-` だけを許可する。
*/
function validateName(kind, name) {
	if (typeof name !== "string" || !NAME_PATTERN.test(name)) throw new RangeError(`invalid ${kind}: expected 1 to 64 characters of [A-Za-z0-9_-], actual=${JSON.stringify(name)}`);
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
// src/wasm/ake_wasm.js
/**
* エンジンが依頼する I/O 操作の種類。
* @enum {0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}
*/
const ActionKind = Object.freeze({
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
/**
* 行の追加の結果。
* @enum {0 | 1}
*/
const AppendOutcome = Object.freeze({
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
	* テーブルの partition spec を変更し、履歴に同じ spec が無ければ末尾へ追加し、
	* あればその spec へ切り替えて、現在の spec の ID を返す。
	*
	* `partition` は `{"column": "<カラム名>", "transform": "identity"}` や
	* `{"transform": "hour"}` の形の JSON、またはその配列である。開いているセグメントは
	* 確定し、以降の行の追加は新しい spec で書く。
	* @param {number} table
	* @param {string} partition
	* @returns {number}
	*/
	alterPartition(table, partition) {
		const val2 = +table;
		const ptr0 = passStringToWasm0(partition, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		const len0 = WASM_VECTOR_LEN;
		const ret = wasm.engine_alterPartition(this.__wbg_ptr, val2, ptr0, len0);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] >>> 0;
	}
	/**
	* 組み立てたスキーマで、テーブルのスキーマを末尾に広げる。
	*
	* 既存のカラムの field ID は省略しても引き継ぐ。追加するカラムは左から順に、
	* パーティション用カラムを含むそれまでの最大 ID を超える ID を指定するか、省略して
	* 最大 ID の次を割り当てる。既存のカラムを削除するか、名前、型、NULL の許容、並び、
	* または ID を変更する場合は [`JsError`] を返す。未登録のテーブルを指定した場合、
	* 追加する ID が不正な場合、または採番できる ID がない場合も同様である。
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
	* `field_ids` には型付きのカラムの Iceberg の field ID を追加順に並べ、最後に `payload` の
	* ID を 1 つ加える。パーティション用カラム `_ake_partition_start` の ID は配列に含めず、
	* `partition_column_id` で指定する。`field_ids` を省略すると型付きのカラムと `payload` に、
	* `partition_column_id` を省略するとパーティション用カラムに [`Engine::create_table`] と同じ
	* 規則で ID を割り当てる。
	*
	* `partition` は `{"transform": "hour"}` の形の JSON であり、省略した場合は受け付けた
	* 時刻の 1 時間ごとのパーティションになる。VARIANT の `payload` は、値 transform のソースに
	* 指定できない。
	*
	* `field_ids` の長さが列数と一致しない場合、`partition_column_id` を含む ID が 1 以上
	* [`ake::iceberg::schema::MAX_FIELD_ID`] 以下でない場合、重複する場合、または採番できる
	* ID がない場合は [`JsError`] を返す。対応やパーティションが不正な場合、テーブルの
	* 登録に失敗した場合も [`JsError`] を返す。
	*
	* 成功しても失敗しても、組み立て中の対応は空になる。
	* @param {string} name
	* @param {string} payload
	* @param {string | null} [partition]
	* @param {Int32Array | number[] | null} [field_ids]
	* @param {number | null} [partition_column_id]
	* @returns {number}
	*/
	createJsonTable(name, payload, partition, field_ids, partition_column_id) {
		const val5 = +(isLikeNone(partition_column_id) ? Number.MAX_SAFE_INTEGER : partition_column_id >> 0);
		let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3;
		try {
			ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passStringToWasm0(payload, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
			ptr2 = isLikeNone(partition) ? 0 : passStringToWasm0(partition, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len2 = WASM_VECTOR_LEN;
			ptr3 = isLikeNone(field_ids) ? 0 : passArray32ToWasm0(field_ids, wasm.__wbindgen_malloc);
			len3 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr3) wasm.__wbindgen_free(ptr3, len3 * 4, 4);
			if (ptr2) wasm.__wbindgen_free(ptr2, len2 * 1, 1);
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_createJsonTable(this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, val5);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] >>> 0;
	}
	/**
	* 組み立てたスキーマで、partition spec の履歴を持つテーブルを作り、その ID を返す。
	*
	* `partition_specs` は spec ID の昇順に並ぶ spec の指定の配列である。各 spec は、
	* 1 つ以上のフィールドの指定を並べた配列である。`default_spec_id` は、新しい書き込みに
	* 使う spec の ID であり、履歴の添字である。既存のストアを開き直すときに、カタログに
	* 記録した履歴を渡す。
	*
	* `partition_column_id` にはカタログに記録した `_ake_partition_start` の field ID を渡す。
	* 省略した場合はユーザーカラムの最大 ID の次を割り当てる。ID の範囲、重複、採番に関する
	* 制約と [`JsError`] を返す条件は [`Engine::create_table`] と同じである。履歴が不正な場合や
	* `default_spec_id` が履歴にない場合も [`JsError`] を返す。
	*
	* 成功しても失敗しても、組み立て中のスキーマは空になる。
	* @param {string} name
	* @param {string} partition_specs
	* @param {number} default_spec_id
	* @param {number | null} [partition_column_id]
	* @returns {number}
	*/
	createTableWithHistory(name, partition_specs, default_spec_id, partition_column_id) {
		const val3 = +default_spec_id;
		const val4 = +(isLikeNone(partition_column_id) ? Number.MAX_SAFE_INTEGER : partition_column_id >> 0);
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = passStringToWasm0(partition_specs, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_createTableWithHistory(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3, val4);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] >>> 0;
	}
	/**
	* 組み立てたスキーマでテーブルを作り、その ID を返す。
	*
	* `partition` は `{"column": "<カラム名>", "transform": "identity"}` や
	* `{"transform": "hour"}` の形の JSON、またはその配列である。配列の場合は、並び順のまま
	* 複数フィールドのパーティションになる。省略した場合は、受け付けた時刻の 1 時間ごとの
	* パーティションになる。値 transform (`identity`、`bucket[N]`、`void`) の
	* カラムは Int64 でなければならない (identity transform だけは String も受け付ける)。
	*
	* `partition_column_id` はパーティション用カラム `_ake_partition_start` の Iceberg の
	* field ID であり、partition spec の field ID とは異なる。明示した ID の最大値の次から、
	* すべて省略した場合は 1 から、未指定のユーザーカラムに順に割り当てる。
	* `partition_column_id` を省略した場合は最後に割り当てる。
	*
	* パーティション用カラムを含めて、ID は 1 以上 [`ake::iceberg::schema::MAX_FIELD_ID`] 以下で
	* 重複してはならない。この条件を満たさない場合や採番できる ID がない場合は [`JsError`] を
	* 返す。スキーマやパーティションが不正な場合、テーブルの登録に失敗した場合も同様である。
	*
	* 成功しても失敗しても、組み立て中のスキーマは空になる。
	* @param {string} name
	* @param {string | null} [partition]
	* @param {number | null} [partition_column_id]
	* @returns {number}
	*/
	createTable(name, partition, partition_column_id) {
		const val3 = +(isLikeNone(partition_column_id) ? Number.MAX_SAFE_INTEGER : partition_column_id >> 0);
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len0 = WASM_VECTOR_LEN;
			ptr1 = isLikeNone(partition) ? 0 : passStringToWasm0(partition, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
			len1 = WASM_VECTOR_LEN;
		} catch (e) {
			if (ptr1) wasm.__wbindgen_free(ptr1, len1 * 1, 1);
			if (ptr0) wasm.__wbindgen_free(ptr0, len0 * 1, 1);
			throw e;
		}
		const ret = wasm.engine_createTable(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3);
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
	* 0 以上 2^53 - 1 以下とする。保持期間には、この範囲内の正の整数を使う。パーティション
	* の幅はテーブルの partition spec の時間 transform から決まるため、ここでは指定しない。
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
	* @param {number} initial_wall_ms
	* @param {number} initial_monotonic_ms
	* @param {string[]} retention_table_names
	* @param {Float64Array | number[]} retention_table_ages
	* @param {number | null | undefined} retention_max_age_ms
	* @param {boolean} keep_superseded_segments
	*/
	constructor(row_group_target_bytes, row_group_interval_ms, segment_max_bytes, segment_interval_ms, max_pending_io_bytes, compaction_min_segments, compression, statistics, initial_wall_ms, initial_monotonic_ms, retention_table_names, retention_table_ages, retention_max_age_ms, keep_superseded_segments) {
		const val3 = +row_group_target_bytes;
		const val4 = +row_group_interval_ms;
		const val5 = +segment_max_bytes;
		const val6 = +segment_interval_ms;
		const val7 = +max_pending_io_bytes;
		const val8 = +compaction_min_segments;
		const val9 = +compression;
		const val10 = +statistics;
		const val11 = +initial_wall_ms;
		const val12 = +initial_monotonic_ms;
		const val13 = +(isLikeNone(retention_max_age_ms) ? 0 : retention_max_age_ms);
		const val14 = +keep_superseded_segments;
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
		const ret = wasm.engine_new(val3, val4, val5, val6, val7, val8, val9, val10, val11, val12, ptr0, len0, ptr1, len1, !isLikeNone(retention_max_age_ms), val13, val14);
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
	* 取り出したパーティションの削除の、終了時刻 (次のウィンドウの開始時刻、エポック
	* ミリ秒) を返す。
	*
	* それ以外の通知では 0 を返す。
	* @returns {number}
	*/
	notificationPartitionEndMs() {
		return wasm.engine_notificationPartitionEndMs(this.__wbg_ptr);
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
	* テーブルの partition spec の履歴と、現在の spec ID を JSON で返す。
	*
	* `{"specs": [[{"column": "<カラム名>", "transform": "identity"}], [{"transform": "hour"}]], "currentSpecId": 1}`
	* の形である。値 transform のフィールドは `column` を持ち、時間 transform のフィールドは
	* 持たない。カタログを更新する側が、spec を変更する前にエンジンの履歴と照合するために使う。
	* @param {number} table
	* @returns {string}
	*/
	partitionSpecs(table) {
		let deferred2_0;
		let deferred2_1;
		try {
			const ret = wasm.engine_partitionSpecs(this.__wbg_ptr, table);
			var ptr1 = ret[0];
			var len1 = ret[1];
			if (ret[3]) {
				ptr1 = 0;
				len1 = 0;
				throw takeFromExternrefTable0(ret[2]);
			}
			deferred2_0 = ptr1;
			deferred2_1 = len1;
			return getStringFromWasm0(ptr1, len1);
		} finally {
			wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
		}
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
	* 全カラムに field ID があり、スキーマは末尾へのカラム追加でなければならない。
	* 追加したカラムは NULL で埋める。
	* 元のセグメントは、カタログが新しいスナップショットを公開するまで一覧に残す。
	*
	* `lineage` を省略した場合は行リネージを引き継がず、出力には行リネージのカラムを
	* 書かない。まだカタログへ公開していないセグメントを書き直すときに使う。
	* @param {number} table
	* @param {string[]} paths
	* @param {string | null} [lineage]
	* @returns {boolean}
	*/
	rewriteSegments(table, paths, lineage) {
		const val3 = +table;
		let ptr0, len0, ptr1, len1;
		try {
			ptr0 = passArrayJsValueToWasm0(paths, wasm.__wbindgen_malloc);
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
	* @param {number | null} [min_segments]
	* @returns {boolean}
	*/
	rewrite(tables, lineage, min_segments) {
		const val3 = +(isLikeNone(min_segments) ? Number.MAX_SAFE_INTEGER : min_segments >>> 0);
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
		const ret = wasm.engine_rewrite(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3);
		if (ret[2]) throw takeFromExternrefTable0(ret[1]);
		return ret[0] !== 0;
	}
	/**
	* 組み立て中のスキーマにカラムを 1 つ追加する。
	*
	* - `name`: カラム名
	* - `column_type`: データ型
	* - `nullable`: NULL を許容するかどうか
	* - `id`: Iceberg の field ID。省略した場合、新しいカラムにはエンジンが ID を割り当て、
	*   既存のカラムは [`Engine::alter_table`] で元の ID を引き継ぐ
	* @param {string} name
	* @param {ColumnType} column_type
	* @param {boolean} nullable
	* @param {number | null} [id]
	*/
	schemaAdd(name, column_type, nullable, id) {
		const val2 = +column_type;
		const val3 = +nullable;
		const val4 = +(isLikeNone(id) ? Number.MAX_SAFE_INTEGER : id >> 0);
		const ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
		const len0 = WASM_VECTOR_LEN;
		wasm.engine_schemaAdd(this.__wbg_ptr, ptr0, len0, val2, val3, val4);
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
	* 確定済みのセグメントの bucket transform のパーティションの値を返す。
	*
	* bucket transform ではないパーティション、および添字が範囲外の場合は `undefined` を
	* 返す。
	* @param {number} index
	* @returns {number | undefined}
	*/
	segmentPartitionBucketValue(index) {
		const ret = wasm.engine_segmentPartitionBucketValue(this.__wbg_ptr, index);
		return ret === Number.MAX_SAFE_INTEGER ? void 0 : ret;
	}
	/**
	* 確定済みのセグメントの、Int64 の identity transform のパーティションの値を返す。
	*
	* 時間 transform と String の identity transform のパーティション、および添字が
	* 範囲外の場合は `undefined` を返す。
	* @param {number} index
	* @returns {bigint | undefined}
	*/
	segmentPartitionIdentityValue(index) {
		const ret = wasm.engine_segmentPartitionIdentityValue(this.__wbg_ptr, index);
		return ret[0] === 0 ? void 0 : ret[1];
	}
	/**
	* 確定済みのセグメントが、値 transform のソースが NULL である行のパーティションに
	* 属するかを返す。
	*
	* NULL のパーティションではないパーティション、および添字が範囲外の場合は
	* `undefined` を返す。void transform のパーティションは NULL ではない。
	* @param {number} index
	* @returns {boolean | undefined}
	*/
	segmentPartitionIsNull(index) {
		const ret = wasm.engine_segmentPartitionIsNull(this.__wbg_ptr, index);
		return ret === 0xffffff ? void 0 : ret !== 0;
	}
	/**
	* 確定済みのセグメントが、時間 transform のコンポーネントを持つパーティションに属するかを
	* 返す。
	*
	* 複数フィールドのパーティションでも、時間 transform のフィールドがあれば `true` を返す。
	* 値 transform だけのパーティションと、添字が範囲外の場合は `false` を返す。
	* @param {number} index
	* @returns {boolean}
	*/
	segmentPartitionIsTime(index) {
		return wasm.engine_segmentPartitionIsTime(this.__wbg_ptr, index) !== 0;
	}
	/**
	* 確定済みのセグメントが void transform のパーティションに属するかを返す。
	*
	* void transform ではないパーティション、および添字が範囲外の場合は `undefined` を
	* 返す。
	* @param {number} index
	* @returns {boolean | undefined}
	*/
	segmentPartitionIsVoid(index) {
		const ret = wasm.engine_segmentPartitionIsVoid(this.__wbg_ptr, index);
		return ret === 0xffffff ? void 0 : ret !== 0;
	}
	/**
	* 確定済みのセグメントが属する partition spec の ID を返す。
	*
	* パスに `v<specId>_` の接頭辞が付く spec では 1 以上になる。spec 0 のセグメントは 0 を
	* 返す。添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {number}
	*/
	segmentPartitionSpecId(index) {
		return wasm.engine_segmentPartitionSpecId(this.__wbg_ptr, index) >>> 0;
	}
	/**
	* 確定済みのセグメントのパーティションの開始時刻 (エポックミリ秒) を返す。
	*
	* 時間 transform ではないパーティションでは開始時刻がないため 0 を返す。値 transform の
	* 値は [`Engine::segment_partition_identity_value`] などの専用の関数で読む。
	* 添字が範囲外の場合は 0 を返す。
	* @param {number} index
	* @returns {number}
	*/
	segmentPartitionStartMs(index) {
		return wasm.engine_segmentPartitionStartMs(this.__wbg_ptr, index);
	}
	/**
	* 確定済みのセグメントの、String の identity transform のパーティションの値を返す。
	*
	* String の identity transform ではないパーティション、および添字が範囲外の場合は
	* `undefined` を返す。
	* @param {number} index
	* @returns {string | undefined}
	*/
	segmentPartitionStringIdentityValue(index) {
		const ret = wasm.engine_segmentPartitionStringIdentityValue(this.__wbg_ptr, index);
		let v1;
		if (ret[0] !== 0) {
			v1 = getStringFromWasm0(ret[0], ret[1]);
			wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		}
		return v1;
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
	* 起動した実時刻の上で期限切れに見えるパーティションの、セグメントの合計バイト数を返す。
	* @returns {bigint}
	*/
	startupExpiryCandidateBytes() {
		const ret = wasm.engine_startupExpiryCandidateBytes(this.__wbg_ptr);
		return BigInt.asUintN(64, ret);
	}
	/**
	* 起動した実時刻の上で期限切れに見えるパーティションの数を返す。
	*
	* パーティションの終了時刻はテーブルの partition spec から決まるため、テーブルを登録した
	* 分だけを数える。
	* @returns {number}
	*/
	startupExpiryCandidatePartitions() {
		return wasm.engine_startupExpiryCandidatePartitions(this.__wbg_ptr) >>> 0;
	}
	/**
	* 起動した実時刻の上で期限切れに見えるパーティションの、セグメントの数を返す。
	* @returns {number}
	*/
	startupExpiryCandidateSegments() {
		return wasm.engine_startupExpiryCandidateSegments(this.__wbg_ptr) >>> 0;
	}
	/**
	* テーブルのユーザーカラムとパーティション用カラムの field ID を JSON で返す。
	*
	* `{"fields":[{"name":"id","id":1}],"partitionColumnId":2}` の形である。共有している
	* エンジンの既存登録から field ID を読み、metadata.json と一致させるために使う。
	* `table` が未登録の場合は [`JsError`] を返す。
	* @param {number} table
	* @returns {string}
	*/
	tableFieldIds(table) {
		let deferred2_0;
		let deferred2_1;
		try {
			const ret = wasm.engine_tableFieldIds(this.__wbg_ptr, table);
			var ptr1 = ret[0];
			var len1 = ret[1];
			if (ret[3]) {
				ptr1 = 0;
				len1 = 0;
				throw takeFromExternrefTable0(ret[2]);
			}
			deferred2_0 = ptr1;
			deferred2_1 = len1;
			return getStringFromWasm0(ptr1, len1);
		} finally {
			wasm.__wbindgen_free(deferred2_0, deferred2_1, 1);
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
	*
	* 先頭の行 ID を持たない来歴が残っている場合は例外を投げる。`-1` などの代わりの値を
	* 返すと、呼び出し側が有効な行 ID と取り違えるためである。
	* @returns {BigInt64Array}
	*/
	takeFileOrigins() {
		const ret = wasm.icebergartifacts_takeFileOrigins(this.__wbg_ptr);
		if (ret[3]) throw takeFromExternrefTable0(ret[2]);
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
	/**
	* 指定した添字の、新しく書いた削除 manifest の内容を取り出す。
	*
	* 添字が範囲外の場合は空のバイト列を返す。
	* @param {number} index
	* @returns {Uint8Array}
	*/
	takeWrittenDeleteManifest(index) {
		const ret = wasm.icebergartifacts_takeWrittenDeleteManifest(this.__wbg_ptr, index);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* 指定した添字の、新しく書いたデータ manifest の内容を取り出す。
	*
	* 添字が範囲外の場合は空のバイト列を返す。
	* @param {number} index
	* @returns {Uint8Array}
	*/
	takeWrittenManifest(index) {
		const ret = wasm.icebergartifacts_takeWrittenManifest(this.__wbg_ptr, index);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* version-hint.text の場所を返す。
	*
	* これは Iceberg の仕様ではなく、カタログを持たない読み手 (DuckDB など) が
	* 最新版を解決するための慣習である。
	* @returns {string}
	*/
	versionHintPath() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.icebergartifacts_versionHintPath(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* version-hint.text の内容を返す。
	*
	* 内容は版番号だけで、改行を含めない。
	* @returns {string}
	*/
	versionHint() {
		let deferred1_0;
		let deferred1_1;
		try {
			const ret = wasm.icebergartifacts_versionHint(this.__wbg_ptr);
			deferred1_0 = ret[0];
			deferred1_1 = ret[1];
			return getStringFromWasm0(ret[0], ret[1]);
		} finally {
			wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
		}
	}
	/**
	* 新しく書いた削除 manifest のパスを、spec ID の昇順に返す。
	* @returns {string[]}
	*/
	writtenDeleteManifestPaths() {
		const ret = wasm.icebergartifacts_writtenDeleteManifestPaths(this.__wbg_ptr);
		var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
		return v1;
	}
	/**
	* 新しく書いたデータ manifest のパスを、spec ID の昇順に返す。
	* @returns {string[]}
	*/
	writtenManifestPaths() {
		const ret = wasm.icebergartifacts_writtenManifestPaths(this.__wbg_ptr);
		var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
		wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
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
/**
* エンジンからの通知の種類。
* @enum {0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}
*/
const NotificationKind = Object.freeze({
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
* push で送信する Parquet のデータ本体と Footer の組み立て方。
*/
var ParquetPushFile = class ParquetPushFile {
	static __wrap(ptr) {
		const obj = Object.create(ParquetPushFile.prototype);
		obj.__wbg_ptr = ptr;
		ParquetPushFileFinalization.register(obj, obj.__wbg_ptr, obj);
		return obj;
	}
	__destroy_into_raw() {
		const ptr = this.__wbg_ptr;
		this.__wbg_ptr = 0;
		ParquetPushFileFinalization.unregister(this);
		return ptr;
	}
	free() {
		const ptr = this.__destroy_into_raw();
		wasm.__wbg_parquetpushfile_free(ptr, 0);
	}
	/**
	* 変換後の Footer メタデータを取り出す。バイト数と Magic Bytes は含めない。
	* @returns {Uint8Array}
	*/
	takeMetadata() {
		const ret = wasm.parquetpushfile_takeMetadata(this.__wbg_ptr);
		var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
		return v1;
	}
	/**
	* 元ファイルから残す範囲を、開始位置と終了位置 (含まない) の組の列として取り出す。
	* @returns {BigUint64Array}
	*/
	takeRanges() {
		const ret = wasm.parquetpushfile_takeRanges(this.__wbg_ptr);
		var v1 = getArrayU64FromWasm0(ret[0], ret[1]).slice();
		wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
		return v1;
	}
};
if (Symbol.dispose) ParquetPushFile.prototype[Symbol.dispose] = ParquetPushFile.prototype.free;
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
const ParquetPushFileFinalization = typeof FinalizationRegistry === "undefined" ? {
	register: () => {},
	unregister: () => {}
} : new FinalizationRegistry((ptr) => wasm.__wbg_parquetpushfile_free(ptr, 1));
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
function getArrayU64FromWasm0(ptr, len) {
	ptr = ptr >>> 0;
	return getBigUint64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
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
// src/wasm.ts
/** UTF-16 の 1 コード単位を UTF-8 にしたときの最大のバイト数 */
const UTF8_MAX_BYTES_PER_UNIT = 3;
/** データ型に対応する、ake-wasm の列挙型の値 */
const COLUMN_TYPES = {
	boolean: ColumnType.Boolean,
	int32: ColumnType.Int32,
	int64: ColumnType.Int64,
	float32: ColumnType.Float32,
	float64: ColumnType.Float64,
	binary: ColumnType.Binary,
	string: ColumnType.String
};
/** JSON の値を写す先のデータ型に対応する、ake-wasm の列挙型の値 */
const JSON_COLUMN_TYPES = {
	boolean: JsonColumnType.Boolean,
	int64: JsonColumnType.Int64,
	float64: JsonColumnType.Float64,
	string: JsonColumnType.String,
	timestampRfc3339: JsonColumnType.TimestampRfc3339,
	timestampUnixSeconds: JsonColumnType.TimestampUnixSeconds,
	timestampUnixMilliseconds: JsonColumnType.TimestampUnixMillis
};
/** 圧縮方式に対応する、ake-wasm の列挙型の値 */
const COMPRESSION_CODECS = {
	uncompressed: CompressionCodec.Uncompressed,
	zstd: CompressionCodec.Zstd
};
/** i32 への変換で小数や桁あふれが別の有効な ID に化ける前に検証する */
function checkedFieldId(id) {
	if (!isValidFieldId(id)) throw new RangeError(`invalid field id: expected=positive non-reserved integer, actual=${String(id)}`);
	return id;
}
function optionalFieldId(id) {
	return id === void 0 ? void 0 : checkedFieldId(id);
}
/** Wasm の i32 配列へ変換する前に、すべてのカラムの ID を検証する */
function fieldIdArray(ids) {
	return Int32Array.from(ids, checkedFieldId);
}
/** カラム追加、書き直しでもテーブル作成時と同じ定義を渡す */
function setSchema(engine, fields, defaults) {
	engine.schemaClear();
	for (const field of fields) {
		engine.schemaAdd(field.name, COLUMN_TYPES[field.type], field.nullable, optionalFieldId(field.id));
		if (defaults !== void 0 && hasDefaultValue(defaults, field.name)) {
			const value = defaults[field.name];
			if (value !== void 0) engine.schemaSetDefault(field.name, COLUMN_TYPES[field.type], value);
		}
	}
}
/** テーブルの field ID の JSON を読み取る */
function parseTableFieldIds(text) {
	const parsed = JSON.parse(text);
	if (typeof parsed !== "object" || parsed === null) throw new Error(`invalid table field ids: expected=object, actual=${text}`);
	const rawFields = Reflect.get(parsed, "fields");
	const partitionColumnId = Reflect.get(parsed, "partitionColumnId");
	if (!Array.isArray(rawFields)) throw new TypeError(`invalid table field ids: expectedFields=array, actualFields=${JSON.stringify(rawFields)}`);
	if (!isValidFieldId(partitionColumnId)) throw new Error(`invalid table partition column id: expected=positive non-reserved integer, actual=${JSON.stringify(partitionColumnId)}`);
	return {
		fields: rawFields.map((raw, index) => {
			if (typeof raw !== "object" || raw === null) throw new Error(`invalid table field id entry: index=${index}, expected=object, actual=${JSON.stringify(raw)}`);
			const name = Reflect.get(raw, "name");
			const id = Reflect.get(raw, "id");
			if (typeof name !== "string" || !isValidFieldId(id)) throw new Error(`invalid table field id entry: index=${index}, expectedName=string, actualName=${JSON.stringify(name)}, expectedId=positive non-reserved integer, actualId=${JSON.stringify(id)}`);
			return {
				name,
				id
			};
		}),
		partitionColumnId
	};
}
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
/**
* Wasm が返した partition spec の履歴と現在の spec ID を読み取る
*
* `{"specs": [[{"column": "kind", "transform": "identity"}], [{"transform": "hour"}]], "currentSpecId": 1}`
* の形を読む。値 transform のフィールドは `column` を持ち、時間 transform のフィールドは
* 持たない。読めない場合は失敗させる。
*/
function parsePartitionHistory(text) {
	const parsed = JSON.parse(text);
	if (typeof parsed !== "object" || parsed === null) throw new Error("invalid partition spec history: not an object");
	const specsValue = Reflect.get(parsed, "specs");
	const currentSpecId = Reflect.get(parsed, "currentSpecId");
	if (!Array.isArray(specsValue)) throw new TypeError("invalid partition spec history: specs is not an array");
	const specs = [];
	for (const specValue of specsValue) {
		if (!Array.isArray(specValue) || specValue.length === 0) throw new Error("invalid partition spec history: a spec has no fields");
		const definitions = [];
		for (const fieldValue of specValue) {
			if (typeof fieldValue !== "object" || fieldValue === null) throw new Error("invalid partition spec history: a field is not an object");
			const transform = Reflect.get(fieldValue, "transform");
			const column = Reflect.get(fieldValue, "column");
			if (typeof transform !== "string") throw new TypeError("invalid partition spec history: a transform is not a string");
			const normalizedTransform = partitionTransformOf(transform);
			if (normalizedTransform === void 0) throw new Error(`invalid partition spec history: transform=${JSON.stringify(transform)}`);
			if (column === void 0) definitions.push({ transform: normalizedTransform });
			else if (typeof column === "string") definitions.push({
				column,
				transform: normalizedTransform
			});
			else throw new Error("invalid partition spec history: a column is not a string");
		}
		specs.push(normalizePartition(definitions));
	}
	if (typeof currentSpecId !== "number" || !Number.isSafeInteger(currentSpecId) || currentSpecId < 0 || currentSpecId >= specs.length) throw new Error("invalid partition spec history: currentSpecId is out of range");
	return {
		specs,
		currentSpecId
	};
}
/**
* ake-wasm のエンジン 1 つを包むクラス
*
* ここでは I/O を行わない。エンジンが依頼する操作を取り出し、結果を通知するだけである。
*/
var AkeEngine = class AkeEngine {
	#engine;
	#onPanic;
	#encoder = new TextEncoder();
	/** 文字列のカラムを UTF-8 にするための作業領域。足りなくなったら作り直す */
	#scratch = /* @__PURE__ */ new Uint8Array(0);
	constructor(engine, onPanic) {
		this.#engine = engine;
		this.#onPanic = onPanic;
		panicListeners.add(onPanic);
	}
	/**
	* Wasm のインスタンスを準備し、その上にエンジンを作る
	*
	* インスタンスは JavaScript の実行環境ごとに 1 つだけ作られ、`wasm` は最初の呼び出しの
	* ものだけが使われる。
	*
	* `onPanic` は、エンジンのバグなどで Wasm がパニックしたときにメッセージを受け取る。
	* パニックした後は、同じインスタンスの上のどのエンジンも使えない。
	*/
	static async create(wasm, options, onPanic) {
		const retention = normalizeRetention(options.retention);
		const tables = Object.entries(retention?.tableMaxAgeMs ?? {});
		await instantiate(wasm);
		const clock = options.initialClock ?? {
			wallMs: Date.now(),
			monotonicMs: performance.now()
		};
		const engine = call(() => new Engine(options.rowGroupTargetBytes, options.rowGroupIntervalMs, options.segmentMaxBytes, options.segmentIntervalMs, options.maxPendingIoBytes, options.compactionMinSegments, COMPRESSION_CODECS[options.compression], options.statistics, clock.wallMs, clock.monotonicMs, tables.map(([name]) => name), Float64Array.from(tables, ([, age]) => age), retention?.maxAgeMs, options.keepSupersededSegments ?? false));
		return new AkeEngine(engine, onPanic);
	}
	/** エンジンを破棄する。破棄した後はこのオブジェクトを使えない */
	free() {
		panicListeners.delete(this.#onPanic);
		if (panicReport !== void 0) return;
		call(() => {
			this.#engine.free();
		});
	}
	/** 起動時と同じ時計の単調時刻を通知する */
	tick(monotonicMs) {
		call(() => {
			this.#engine.tick(monotonicMs);
		});
	}
	/** テーブルを作り、その ID を返す */
	createTable(name, fields, partition, partitionColumnId) {
		return call(() => {
			const engine = this.#engine;
			setSchema(engine, fields);
			return engine.createTable(name, partition === void 0 ? void 0 : JSON.stringify(normalizePartition(partition)), optionalFieldId(partitionColumnId));
		});
	}
	/**
	* partition spec の履歴を持つテーブルを作り、その ID を返す
	*
	* `partitions` は spec ID の昇順に並ぶ spec の指定である。既存のストアを開き直すときに、
	* カタログに記録した履歴を渡す。`defaultSpecId` は新しい書き込みに使う spec の ID である。
	*/
	createTableWithHistory(name, fields, partitions, defaultSpecId, partitionColumnId) {
		return call(() => {
			const engine = this.#engine;
			setSchema(engine, fields);
			return engine.createTableWithHistory(name, JSON.stringify(partitions), defaultSpecId, optionalFieldId(partitionColumnId));
		});
	}
	/** テーブルの partition spec を変更し、履歴に同じ spec が無ければ末尾へ追加し、あればその spec へ切り替えて、現在の spec の ID を返す */
	alterPartition(table, partition) {
		return call(() => this.#engine.alterPartition(table, JSON.stringify(partition)));
	}
	/** テーブルの partition spec の履歴と、現在の spec ID を返す */
	partitionSpecs(table) {
		return call(() => parsePartitionHistory(this.#engine.partitionSpecs(table)));
	}
	/** テーブルの field ID を返す */
	tableFieldIds(table) {
		return call(() => parseTableFieldIds(this.#engine.tableFieldIds(table)));
	}
	/** テーブルのスキーマを、末尾へのカラム追加で広げる */
	alterTable(table, fields) {
		call(() => {
			const engine = this.#engine;
			setSchema(engine, fields);
			engine.alterTable(table);
		});
	}
	/**
	* 起動時と同じ時計の単調時刻で、テーブルに行を追加する
	*
	* 完了していない書き込みが多すぎて拒否された場合は "backpressure" を返す。
	* スキーマに合わないなど、それ以外の理由で追加できなかった場合は例外を投げる。
	*/
	append(table, columns, monotonicMs) {
		return call(() => {
			const engine = this.#engine;
			engine.batchClear();
			for (const column of columns) {
				this.#addColumn(column);
				if (column.validity !== void 0) engine.batchSetValidity(column.validity);
			}
			switch (engine.append(table, monotonicMs)) {
				case AppendOutcome.Appended: return "ok";
				case AppendOutcome.Backpressure: return "backpressure";
			}
		});
	}
	/**
	* JSON のテキストを行として取り込むテーブルを作り、その ID を返す
	*
	* `payload` は、テキストの全体を入れる VARIANT のカラムの名前である。
	*/
	createJsonTable(name, columns, payload, shredded, partition, fieldIds, partitionColumnId) {
		return call(() => {
			const engine = this.#engine;
			engine.jsonMappingClear();
			for (const column of columns) engine.jsonMappingAdd(column.name, column.key, JSON_COLUMN_TYPES[column.type], column.nullable);
			for (const key of shredded) engine.jsonShreddingAdd(key);
			return engine.createJsonTable(name, payload, JSON.stringify(partition), fieldIds === void 0 ? void 0 : fieldIdArray(fieldIds), optionalFieldId(partitionColumnId));
		});
	}
	/**
	* JSON のテキストを 1 件 1 行として、テーブルに追加する
	*
	* 行にできなかったテキストは取り込まず、残りのテキストだけを追加する。
	* JSON を取り込むテーブルではない場合は例外を投げる。
	*/
	appendJson(table, texts, monotonicMs) {
		const { data, lengths } = this.#encodeStrings(texts);
		return this.appendJsonEncoded(table, data, lengths, monotonicMs);
	}
	/**
	* UTF-8 にした JSON のテキストを 1 件 1 行として、テーブルに追加する
	*
	* 呼び出し側で UTF-8 にしておくことで、worker の structured clone と変換を省く。
	* `lengths` は `data` の値を区切る長さである。
	*/
	appendJsonEncoded(table, data, lengths, monotonicMs) {
		return call(() => {
			const engine = this.#engine;
			const outcome = engine.appendJson(table, data, lengths, monotonicMs);
			const rejected = [];
			const count = engine.jsonRejectedCount();
			for (let index = 0; index < count; index += 1) rejected.push({
				index: engine.jsonRejectedIndex(index),
				reason: engine.jsonRejectedReason(index)
			});
			switch (outcome) {
				case AppendOutcome.Appended: return {
					status: "ok",
					rejected
				};
				case AppendOutcome.Backpressure: return {
					status: "backpressure",
					rejected
				};
			}
		});
	}
	/** コミットを依頼し、その ID を返す */
	commit() {
		return call(() => this.#engine.commit());
	}
	/**
	* 次に実行すべき I/O 操作を取り出す
	*
	* 書き込むバイト列は Wasm のメモリからコピーして返す。
	*/
	pollAction() {
		return call(() => {
			const engine = this.#engine;
			const kind = engine.pollAction();
			if (kind === void 0) return;
			const operation = engine.actionOperation();
			switch (kind) {
				case ActionKind.List: return {
					kind: "list",
					operation
				};
				case ActionKind.Create: return {
					kind: "create",
					operation,
					path: engine.actionPath()
				};
				case ActionKind.Write: return {
					kind: "write",
					operation,
					path: engine.actionPath(),
					offset: engine.actionOffset(),
					bytes: engine.takeActionBytes()
				};
				case ActionKind.Sync: return {
					kind: "sync",
					operation,
					path: engine.actionPath()
				};
				case ActionKind.Rename: return {
					kind: "rename",
					operation,
					from: engine.actionPath(),
					to: engine.actionRenameTarget()
				};
				case ActionKind.Delete: return {
					kind: "delete",
					operation,
					path: engine.actionPath()
				};
				case ActionKind.Read: return {
					kind: "read",
					operation,
					path: engine.actionPath()
				};
				case ActionKind.DeleteDirectory: return {
					kind: "deleteDirectory",
					operation,
					path: engine.actionPath()
				};
			}
		});
	}
	/** I/O 操作の成功を通知する */
	ioCompleted(operation) {
		call(() => {
			this.#engine.ioCompleted(operation);
		});
	}
	/** I/O 操作の失敗を通知する */
	ioFailed(operation) {
		call(() => {
			this.#engine.ioFailed(operation);
		});
	}
	/** ファイルの読み込みの成功を、読んだ内容とともに通知する */
	readCompleted(operation, bytes) {
		call(() => {
			this.#engine.readCompleted(operation, bytes);
		});
	}
	/** ファイルの列挙の成功を、その結果とともに通知する */
	listed(operation, entries) {
		call(() => {
			const engine = this.#engine;
			engine.listClear();
			for (const entry of entries) engine.listAdd(entry.path, entry.size);
			engine.listed(operation);
		});
	}
	/** 次の通知を取り出す */
	pollNotification() {
		return call(() => {
			const engine = this.#engine;
			const kind = engine.pollNotification();
			if (kind === void 0) return;
			switch (kind) {
				case NotificationKind.Ready: return {
					kind: "ready",
					deletedIncompleteSegments: engine.notificationDeletedSegments(),
					deletedSupersededSegments: engine.notificationSupersededSegments()
				};
				case NotificationKind.RecoveryFailed: return {
					kind: "recoveryFailed",
					reason: engine.notificationRecoveryReason()
				};
				case NotificationKind.SegmentSealed: return {
					kind: "segmentSealed",
					path: engine.notificationPath(),
					rows: engine.notificationRows(),
					bytes: engine.notificationBytes()
				};
				case NotificationKind.SegmentFailed: return {
					kind: "segmentFailed",
					table: engine.notificationTable(),
					path: engine.notificationPath(),
					lostRows: engine.notificationRows()
				};
				case NotificationKind.CommitCompleted: return {
					kind: "commitCompleted",
					commit: engine.notificationCommit()
				};
				case NotificationKind.CommitFailed: return {
					kind: "commitFailed",
					commit: engine.notificationCommit()
				};
				case NotificationKind.CompactionCompleted: return {
					kind: "compactionCompleted",
					path: engine.notificationPath(),
					rows: engine.notificationRows(),
					bytes: engine.notificationBytes(),
					replaced: engine.notificationReplacedSegments()
				};
				case NotificationKind.CompactionFailed: {
					const skipped = engine.notificationPath();
					return {
						kind: "compactionFailed",
						skipped: skipped === "" ? void 0 : skipped
					};
				}
				case NotificationKind.CompactionCancelledByRetention: return { kind: "compactionCancelledByRetention" };
				case NotificationKind.PartitionDropped: return {
					kind: "partitionDropped",
					table: engine.notificationPartitionTable(),
					partitionStartMs: engine.notificationPartitionStartMs(),
					partitionEndMs: engine.notificationPartitionEndMs(),
					segments: engine.notificationPartitionSegments(),
					bytes: engine.notificationPartitionBytes()
				};
				case NotificationKind.PartitionDropFailed: return {
					kind: "partitionDropFailed",
					table: engine.notificationPartitionTable(),
					partitionStartMs: engine.notificationPartitionStartMs(),
					partitionEndMs: engine.notificationPartitionEndMs(),
					segments: engine.notificationPartitionSegments(),
					bytes: engine.notificationPartitionBytes()
				};
			}
		});
	}
	/** 確定済みのセグメントの一覧を返す */
	segments() {
		return call(() => {
			const engine = this.#engine;
			const segments = [];
			const count = engine.segmentCount();
			for (let index = 0; index < count; index += 1) {
				const partitionIdentity = engine.segmentPartitionIdentityValue(index);
				const partitionStringIdentity = engine.segmentPartitionStringIdentityValue(index);
				const partitionBucket = engine.segmentPartitionBucketValue(index);
				const partitionVoid = engine.segmentPartitionIsVoid(index);
				const partitionNull = engine.segmentPartitionIsNull(index);
				const path = engine.segmentPath(index);
				const partitionName = path.split("/").at(-2) ?? "";
				segments.push({
					path,
					table: engine.segmentTable(index),
					partitionStartMs: engine.segmentPartitionStartMs(index),
					partitionIsTime: engine.segmentPartitionIsTime(index),
					partitionName,
					partitionSpecId: engine.segmentPartitionSpecId(index),
					...partitionIdentity === void 0 ? {} : { partitionIdentity },
					...partitionStringIdentity === void 0 ? {} : { partitionStringIdentity },
					...partitionBucket === void 0 ? {} : { partitionBucket },
					...partitionVoid === void 0 ? {} : { partitionVoid },
					...partitionNull === void 0 ? {} : { partitionNull },
					sequence: engine.segmentSequence(index),
					lastSequence: engine.segmentLastSequence(index),
					bytes: engine.segmentBytes(index),
					rows: engine.segmentRows(index)
				});
			}
			return segments;
		});
	}
	/**
	* 小さなセグメントをまとめて書き直すコンパクションを、1 つ始める
	*
	* 始めた場合は true を返す。まとめられるセグメントがない場合と、既にコンパクションが
	* 進行中の場合は false を返す。完了または中止は通知で知らされる。
	*/
	compact() {
		return call(() => this.#engine.compact());
	}
	/** 入力を残したまま、小さなセグメントをまとめて書き直す */
	rewrite(tables, lineage, minSegments) {
		return call(() => this.#engine.rewrite(tables === void 0 ? void 0 : [...tables], lineage === void 0 ? void 0 : JSON.stringify(lineage), minSegments));
	}
	/**
	* 指定したセグメントを、指定したスキーマで書き直す
	*
	* `lineage` を省略した場合は行リネージを引き継がず、出力に行 ID のカラムを書かない。
	*/
	rewriteSegments(table, paths, fields, defaults, lineage) {
		return call(() => {
			const engine = this.#engine;
			setSchema(engine, fields, defaults);
			return engine.rewriteSegments(table, [...paths], lineage === void 0 ? void 0 : JSON.stringify(lineage));
		});
	}
	/** 指定したパスを確定済みの一覧から外す。ファイルは削除しない */
	removeSealed(paths) {
		return call(() => this.#engine.removeSealed([...paths]));
	}
	/** rewrite が残した元のセグメントを、一覧から外して削除する */
	finalize(paths) {
		return call(() => this.#engine.finalize([...paths]));
	}
	/** コンパクションが進行中かどうかを返す */
	isCompacting() {
		return call(() => this.#engine.isCompacting());
	}
	/** 完了していない書き込みの合計バイト数を返す */
	pendingIoBytes() {
		return call(() => this.#engine.pendingIoBytes());
	}
	/**
	* 起動した実時刻の上で期限切れに見えるパーティションの概要を返す
	*
	* パーティションの終了時刻はテーブルの partition spec の時間 transform から決まるため、
	* テーブルを登録した分だけを数える。
	*/
	startupExpiryCandidates() {
		return call(() => {
			const engine = this.#engine;
			return {
				partitions: engine.startupExpiryCandidatePartitions(),
				segments: engine.startupExpiryCandidateSegments(),
				bytes: engine.startupExpiryCandidateBytes()
			};
		});
	}
	/** 組み立て中のバッチにカラムを 1 つ追加する */
	#addColumn(column) {
		const engine = this.#engine;
		if (column.type === "encoded-string") {
			engine.batchAddString(column.data, column.lengths);
			return;
		}
		switch (column.type) {
			case "boolean":
				engine.batchAddBoolean(column.values);
				return;
			case "int32":
				engine.batchAddInt32(column.values);
				return;
			case "int64":
				engine.batchAddInt64(column.values);
				return;
			case "float32":
				engine.batchAddFloat32(column.values);
				return;
			case "float64":
				engine.batchAddFloat64(column.values);
				return;
			case "binary":
				this.#addBinaries(column.values);
				return;
			case "string": this.#addStrings(column.values);
		}
	}
	/** 文字列のカラムを追加する */
	#addStrings(values) {
		const { data, lengths } = this.#encodeStrings(values);
		this.#engine.batchAddString(data, lengths);
	}
	/**
	* 文字列の並びを「連結した UTF-8 のバイト列」と「値ごとの長さの並び」にする
	*
	* 値ごとにバイト列を作ると、行数に比例して小さな配列の確保が発生して遅い。
	* そのため、すべての値を連結した文字列を 1 つの作業領域へ UTF-8 として書き込む。
	* 返すバイト列は作業領域の一部であり、次に呼び出すまでの間だけ有効である。
	*/
	#encodeStrings(values) {
		const joined = values.join("");
		const capacity = joined.length * UTF8_MAX_BYTES_PER_UNIT;
		if (this.#scratch.length < capacity) this.#scratch = new Uint8Array(capacity);
		const data = this.#scratch;
		const lengths = new Uint32Array(values.length);
		let dataLength = this.#encoder.encodeInto(joined, data).written;
		if (dataLength === joined.length) for (const [index, value] of values.entries()) lengths[index] = value.length;
		else {
			dataLength = 0;
			for (const [index, value] of values.entries()) {
				const { written } = this.#encoder.encodeInto(value, data.subarray(dataLength));
				lengths[index] = written;
				dataLength += written;
			}
		}
		return {
			data: data.subarray(0, dataLength),
			lengths
		};
	}
	/** バイト列のカラムを「連結したバイト列」と「値ごとの長さの並び」にして追加する */
	#addBinaries(values) {
		let dataLength = 0;
		for (const value of values) dataLength += value.length;
		const data = new Uint8Array(dataLength);
		const lengths = new Uint32Array(values.length);
		let offset = 0;
		for (const [index, value] of values.entries()) {
			data.set(value, offset);
			offset += value.length;
			lengths[index] = value.length;
		}
		this.#engine.batchAddBinary(data, lengths);
	}
};
// src/engine.ts
/** I/O 操作が対象とするパスを返す。列挙のように対象がない場合は undefined を返す */
function actionPathOf(action) {
	return action.kind === "rename" ? action.from : action.path;
}
/** 書き込み途中で、まだ公開していないファイルのパスかどうかを返す */
function isIncompletePath(path) {
	return path.endsWith(".tmp");
}
/** エンジンとストレージをつなぎ、I/O を順に実行するクラス */
var EngineRunner = class EngineRunner {
	#engine;
	#storage;
	#listener;
	#deleteGuard;
	/** コミットの ID ごとの、完了を待っている Promise */
	#commits = /* @__PURE__ */ new Map();
	/** 進行中のコンパクションの結末を待っている Promise */
	#compactionWaiter;
	/** 同時に依頼された手動のコンパクションが共有する処理 */
	#compacting;
	/** 手動のコンパクションと書き換えの依頼を、1 つずつ実行する待ち行列 */
	#compactionQueue = Promise.resolve();
	/** テーブル名からエンジンのテーブル ID への対応 */
	#tables = /* @__PURE__ */ new Map();
	/** 実行中の I/O の処理。実行していない間は undefined */
	#pumping;
	/** I/O の処理の実行中に、新たな処理の開始を求められたかどうか */
	#rerun = false;
	/** 読み取りのリース解放を待っている削除。ほかの I/O とは並行して進める */
	#backgroundDeletes = /* @__PURE__ */ new Set();
	/** 起動時の復旧の結果。まだ通知されていない間は undefined */
	#recovery;
	/** Wasm のパニックなどで、これ以上続けられなくなった理由 */
	#fatal;
	/** 閉じる処理を開始したら、その結果を後から呼び出した処理とも共有する */
	#closing;
	constructor(engine, storage, listener, deleteGuard) {
		this.#engine = engine;
		this.#storage = storage;
		this.#listener = listener;
		this.#deleteGuard = deleteGuard;
	}
	/**
	* エンジンを作り、起動時の復旧が完了するまで待つ
	*
	* 復旧では、ストアにあるファイルを列挙し、異常終了で残った不完全なセグメントを削除する。
	*/
	static async start(wasm, storage, options, listener, deleteGuard = (operation) => operation()) {
		const holder = { runner: void 0 };
		try {
			const engine = await AkeEngine.create(wasm, options, (message) => {
				holder.runner?.fail(/* @__PURE__ */ new Error(`wasm panicked: ${message}`));
			});
			const runner = new EngineRunner(engine, storage, listener, deleteGuard);
			holder.runner = runner;
			await runner.pump();
			if (runner.#fatal !== void 0) throw runner.#fatal;
			const recovery = runner.#recovery;
			if (recovery === void 0) throw new Error("recovery failed: no result was reported");
			if (recovery.kind === "recoveryFailed") throw new Error(`recovery failed: ${recovery.reason}`);
			return {
				runner,
				deletedIncompleteSegments: recovery.deletedIncompleteSegments,
				startupExpiryCandidates: runner.startupExpiryCandidates()
			};
		} catch (error) {
			try {
				await (holder.runner === void 0 ? storage.close() : holder.runner.close());
			} catch {}
			throw error;
		}
	}
	/** 起動した実時刻の上で期限切れに見えるパーティションの概要を返す */
	startupExpiryCandidates() {
		return this.#engine.startupExpiryCandidates();
	}
	/** テーブルを作る */
	createTable(name, fields, partition, partitionColumnId) {
		this.#ensureUsable();
		this.#tables.set(name, this.#engine.createTable(name, fields, partition, partitionColumnId));
	}
	/** partition spec の履歴を持つテーブルを作る */
	createTableWithHistory(name, fields, partitions, defaultSpecId, partitionColumnId) {
		this.#ensureUsable();
		this.#tables.set(name, this.#engine.createTableWithHistory(name, fields, partitions, defaultSpecId, partitionColumnId));
	}
	/**
	* テーブルの partition spec を変更し、履歴に同じ spec が無ければ末尾へ追加し、あれば
	* その spec へ切り替えて、現在の spec の ID を返す
	*/
	alterPartition(name, partition) {
		this.#ensureUsable();
		const tableId = this.#tables.get(name);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${name}`);
		const specId = this.#engine.alterPartition(tableId, partition);
		this.#schedule();
		return specId;
	}
	/**
	* テーブルの partition spec の履歴と、現在の spec ID を返す
	*
	* エンジンはタブ間で共有されるため、カタログを更新する側は、spec を変更する前に
	* この履歴と、自分が記録している履歴を照合する。
	*/
	partitionSpecs(name) {
		this.#ensureUsable();
		const tableId = this.#tables.get(name);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${name}`);
		return this.#engine.partitionSpecs(tableId);
	}
	/** テーブルの field ID を返す。共有しているエンジンの既存登録を読むために使う */
	fieldIdsOf(name) {
		this.#ensureUsable();
		const tableId = this.#tables.get(name);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${name}`);
		return this.#engine.tableFieldIds(tableId);
	}
	/** テーブルのスキーマを、末尾へのカラム追加で広げる */
	alterTable(name, fields) {
		this.#ensureUsable();
		const tableId = this.#tables.get(name);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${name}`);
		this.#engine.alterTable(tableId, fields);
		this.#schedule();
	}
	/**
	* 起動時と同じ時計の単調時刻で、テーブルに行を追加する
	*
	* 追加によって依頼された I/O は、この関数が戻った後に非同期で実行される。
	*/
	append(table, columns, monotonicMs) {
		this.#ensureUsable();
		const tableId = this.#tables.get(table);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${table}`);
		const status = this.#engine.append(tableId, columns, monotonicMs);
		this.#schedule();
		return status;
	}
	/** JSON のテキストを行として取り込むテーブルを作る */
	createJsonTable(name, columns, payload, shredded, partition, fieldIds, partitionColumnId) {
		this.#ensureUsable();
		this.#tables.set(name, this.#engine.createJsonTable(name, columns, payload, shredded, partition, fieldIds, partitionColumnId));
	}
	/**
	* JSON のテキストを 1 件 1 行として、テーブルに追加する
	*
	* 行にできなかったテキストは取り込まず、残りのテキストだけを追加する。
	* 追加によって依頼された I/O は、この関数が戻った後に非同期で実行される。
	*/
	appendJson(table, texts, monotonicMs) {
		this.#ensureUsable();
		const tableId = this.#tables.get(table);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${table}`);
		const result = this.#engine.appendJson(tableId, texts, monotonicMs);
		this.#schedule();
		return result;
	}
	/**
	* UTF-8 にした JSON のテキストを、テーブルに追加する
	*
	* 呼び出し側で UTF-8 にしておくことで、文字列の複写と変換を省く。
	*/
	appendJsonEncoded(table, data, lengths, monotonicMs) {
		this.#ensureUsable();
		const tableId = this.#tables.get(table);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${table}`);
		const result = this.#engine.appendJsonEncoded(tableId, data, lengths, monotonicMs);
		this.#schedule();
		return result;
	}
	/** 起動時と同じ時計の単調時刻を通知する */
	tick(monotonicMs) {
		if (this.#fatal !== void 0 || this.#closing !== void 0) return;
		this.#engine.tick(monotonicMs);
		this.#schedule();
	}
	/**
	* これまでに追加した行をすべて確定済みのセグメントとして公開する
	*
	* 対象の行がすべて一度公開されると解決する。その後のリテンションによるドロップは妨げない。
	* 対象の行の一部が I/O の失敗で失われた場合はリジェクトする。
	*/
	async commit() {
		this.#ensureUsable();
		const commit = this.#engine.commit();
		const { promise: completed, resolve, reject } = Promise.withResolvers();
		this.#commits.set(commit, {
			resolve,
			reject
		});
		this.#drainNotifications();
		this.#schedule();
		await completed;
	}
	/**
	* 小さなセグメントをまとめて書き直す
	*
	* まとめられるセグメントがなくなるまで、コンパクションを繰り返す。自動で始まった
	* コンパクションが進行中の場合は、その終了を待ってから続ける。同時に依頼された場合は
	* 一つの処理を共有し、進行中だったコンパクションも含む同じ結果を返す。
	*
	* リテンションで期限切れになった入力や、対象から外せるセグメントを飛ばし、残りをまとめる。
	* 入力を飛ばせずコンパクションを続けられない I/O の失敗は、リジェクトして知らせる。
	*/
	async compact() {
		this.#ensureUsable();
		if (this.#compacting !== void 0) return this.#compacting;
		const compacting = this.#serializeCompaction(() => this.#compact());
		this.#compacting = compacting;
		try {
			return await compacting;
		} finally {
			if (this.#compacting === compacting) this.#compacting = void 0;
		}
	}
	/**
	* 入力を残したまま、小さなセグメントをまとめて書き直す
	*
	* 出力を確定済みの一覧へ追加し、元のセグメントも一覧に残す。Iceberg のカタログを
	* 切り替えた後に finalize で元のセグメントを削除する。
	*
	* 同時に依頼された書き換えやコンパクションは、依頼された順に 1 つずつ実行する。
	* 自動で始まったコンパクションが進行中の場合は、その終了を待ってから書き換える。
	*/
	async rewrite(tables, lineage, minSegments) {
		this.#ensureUsable();
		return await this.#serializeCompaction(() => this.#rewrite(tables, lineage, minSegments));
	}
	/**
	* 指定したセグメントを、指定したスキーマで書き直す
	*
	* スキーマは末尾へのカラム追加でなければならない。追加したカラムは NULL で埋める。
	* 元のセグメントは、カタログを新しいスナップショットへ切り替えた後に finalize で削除する。
	*
	* `lineage` を省略した場合は行リネージを引き継がない。まだカタログへ公開していない
	* セグメントは行 ID を持たないため、書き直すときは省略する。
	*
	* 同時に依頼された書き換えやコンパクションは、依頼された順に 1 つずつ実行する。
	* 自動で始まったコンパクションが進行中の場合は、その終了を待ってから書き換える。
	*/
	async rewriteSegments(table, paths, fields, defaults, lineage) {
		this.#ensureUsable();
		const tableId = this.#tables.get(table);
		if (tableId === void 0) throw new RangeError(`unknown table: name=${table}`);
		return await this.#serializeCompaction(() => this.#rewriteSegments(tableId, paths, fields, defaults, lineage));
	}
	/**
	* 手動のコンパクションと書き換えを、依頼された順に 1 つずつ実行する
	*
	* エンジンは進行中のコンパクションの完了を待つ処理を共有するため、別の依頼が進行中に
	* 来ると、その依頼の結果を自分の結果として受け取ることがある。書き換えの対象や
	* スキーマは依頼ごとに違うため、結果を共有せず、1 つずつ実行する。
	*/
	async #serializeCompaction(operation) {
		const previous = this.#compactionQueue;
		const { promise: release, resolve } = Promise.withResolvers();
		this.#compactionQueue = (async () => {
			await previous;
			await release;
		})();
		await previous;
		try {
			return await operation();
		} finally {
			resolve();
		}
	}
	/** 進行中のコンパクションの結末を待つ */
	async #awaitCompactionOutcome() {
		const { promise, resolve, reject } = Promise.withResolvers();
		this.#compactionWaiter = {
			resolve,
			reject
		};
		this.#schedule();
		const outcome = await promise;
		this.#ensureUsable();
		return outcome;
	}
	/**
	* エンジンが行っているコンパクションが終わるまで待つ
	*
	* 自動で始まったコンパクションの結果は、書き換えの依頼の結果ではない。自分の
	* 書き換えを始める前に、進行中のコンパクションが終わるのを待つ。待っている間に
	* I/O の失敗でコンパクションが中断した場合は、エンジンを続けて使える状態とは
	* 限らないため、書き換えを失敗させる。
	*/
	async #waitForCompactionIdle() {
		while (this.#engine.isCompacting()) {
			const outcome = await this.#awaitCompactionOutcome();
			if (outcome.kind === "compactionFailed" && outcome.skipped === void 0) throw new Error("compaction aborted: the input could not be compacted");
		}
		this.#ensureUsable();
	}
	/** 指定したセグメントを、指定したスキーマで 1 回書き直す */
	async #rewriteSegments(tableId, paths, fields, defaults, lineage) {
		await this.#waitForCompactionIdle();
		if (!this.#engine.rewriteSegments(tableId, paths, fields, defaults, lineage)) return {
			compacted: 0,
			replaced: 0
		};
		const outcome = await this.#awaitCompactionOutcome();
		if (outcome.kind === "compactionCompleted") return {
			compacted: 1,
			replaced: outcome.replaced,
			path: outcome.path
		};
		if (outcome.kind === "compactionFailed") throw new Error("compaction aborted: the input could not be compacted");
		return {
			compacted: 0,
			replaced: 0
		};
	}
	/** 入力を残したまま、コンパクションを 1 回行う */
	async #rewrite(tables, lineage, minSegments) {
		await this.#waitForCompactionIdle();
		if (!this.#engine.rewrite(tables, lineage, minSegments)) return {
			compacted: 0,
			replaced: 0
		};
		const outcome = await this.#awaitCompactionOutcome();
		if (outcome.kind === "compactionCompleted") return {
			compacted: 1,
			replaced: outcome.replaced,
			path: outcome.path
		};
		if (outcome.kind === "compactionFailed" && (tables !== void 0 || lineage !== void 0 || outcome.skipped === void 0)) throw new Error("compaction aborted: the input could not be compacted");
		return {
			compacted: 0,
			replaced: 0
		};
	}
	/** まとめられるセグメントがなくなるまで書き直す */
	async #compact() {
		let compacted = 0;
		let replaced = 0;
		let path;
		for (;;) {
			this.#ensureUsable();
			if (!this.#engine.isCompacting() && !this.#engine.compact()) return {
				compacted,
				replaced,
				...path === void 0 ? {} : { path }
			};
			const { promise, resolve, reject } = Promise.withResolvers();
			this.#compactionWaiter = {
				resolve,
				reject
			};
			this.#schedule();
			const outcome = await promise;
			if (outcome.kind === "compactionCompleted") {
				const { replaced: replacedSegments, path: outputPath } = outcome;
				compacted += 1;
				replaced += replacedSegments;
				path = outputPath;
			} else if (outcome.kind === "compactionFailed" && outcome.skipped === void 0) throw new Error("compaction aborted: the input could not be compacted");
		}
	}
	/** 指定したパスを確定済みの一覧から外す。ファイルは削除しない */
	removeSealed(paths) {
		this.#ensureUsable();
		const removed = this.#engine.removeSealed(paths);
		this.#schedule();
		return Promise.resolve(removed);
	}
	/** rewrite が残した元のセグメントを、一覧から外して削除する */
	finalize(paths) {
		this.#ensureUsable();
		const removed = this.#engine.finalize(paths);
		this.#schedule();
		return Promise.resolve(removed);
	}
	/** 確定済みのセグメントの一覧を返す */
	segments() {
		this.#ensureUsable();
		return this.#engine.segments();
	}
	/** 依頼されている I/O がなくなるまで実行し、その完了を待つ */
	async pump() {
		await (this.#closing ?? this.#drain());
	}
	/** 閉じる途中でも、受理した I/O は最後まで実行する */
	async #drain() {
		this.#schedule();
		for (;;) if (this.#pumping !== void 0) await this.#pumping;
		else if (this.#backgroundDeletes.size > 0) await Promise.allSettled(this.#backgroundDeletes);
		else return;
	}
	/** 実行中の I/O の完了を待ち、エンジンとストレージを閉じる */
	close() {
		this.#closing ??= this.#close();
		return this.#closing;
	}
	/** 依頼済みの I/O を終えてから、ストレージと Wasm の所有権を手放す */
	async #close() {
		try {
			await this.#drain();
		} finally {
			try {
				await this.#storage.close();
			} finally {
				this.fail(/* @__PURE__ */ new Error("store is closed"));
				this.#engine.free();
			}
		}
	}
	/** これ以上続けられないことを記録し、待っているコミットをすべて失敗させる */
	fail(error) {
		this.#fatal ??= error;
		for (const waiter of this.#commits.values()) waiter.reject(error);
		this.#commits.clear();
		this.#compactionWaiter?.reject(error);
		this.#compactionWaiter = void 0;
	}
	/** コンパクションの結末を、待っている Promise へ知らせる */
	#settleCompaction(outcome) {
		this.#compactionWaiter?.resolve(outcome);
		this.#compactionWaiter = void 0;
	}
	/** 続けられない状態であれば、その理由を例外として投げる */
	#ensureUsable() {
		if (this.#fatal !== void 0) throw this.#fatal;
		if (this.#closing !== void 0) throw new Error("store is closing");
	}
	/**
	* I/O の処理が動いていなければ開始する
	*
	* 処理は 1 つだけを動かす。同じファイルに対する操作の順序を入れ替えないためである。
	*/
	#schedule() {
		if (this.#pumping !== void 0) {
			this.#rerun = true;
			return;
		}
		this.#rerun = false;
		this.#pumping = this.#runAndReschedule();
	}
	/** I/O の処理を実行し、その間に求められていれば終了後にもう一度開始する */
	async #runAndReschedule() {
		await this.#run();
		this.#pumping = void 0;
		if (this.#rerun) this.#schedule();
	}
	/**
	* 依頼されている I/O を、取り出した順に 1 つずつ実行する
	*
	* 例外は投げない。エンジンとのやり取りに失敗した場合は fail() に記録して終了する。
	* 削除だけは、読み取りのリースが解放されるまで待つため、別に進める。削除するファイルは
	* 以後書き込まれないので、ほかの I/O と並行しても順序は変わらない。
	*/
	async #run() {
		try {
			for (;;) {
				if (this.#fatal !== void 0) return;
				const action = this.#engine.pollAction();
				if (action === void 0) break;
				await this.#execute(action);
				this.#drainNotifications();
			}
			this.#drainNotifications();
		} catch (error) {
			this.fail(error instanceof Error ? error : new Error(String(error)));
		}
	}
	/** I/O 操作を 1 つ実行し、その結果をエンジンへ通知する */
	async #execute(action) {
		if (action.kind === "list") {
			let entries;
			try {
				entries = await this.#storage.list();
			} catch (error) {
				this.#reportIoFailed(error);
				this.#engine.ioFailed(action.operation);
				return;
			}
			this.#engine.listed(action.operation, entries);
			return;
		}
		if (action.kind === "read") {
			let bytes;
			try {
				bytes = await this.#storage.read(action.path);
			} catch (error) {
				this.#reportIoFailed(error, action.path);
				this.#engine.ioFailed(action.operation);
				return;
			}
			this.#engine.readCompleted(action.operation, bytes);
			return;
		}
		if (action.kind === "delete" || action.kind === "deleteDirectory") {
			if (action.kind === "delete" && isIncompletePath(action.path)) {
				try {
					await this.#storage.delete(action.path);
				} catch (error) {
					this.#reportIoFailed(error, action.path);
					this.#engine.ioFailed(action.operation);
					return;
				}
				this.#engine.ioCompleted(action.operation);
				return;
			}
			this.#startDelete(action);
			return;
		}
		try {
			await this.#perform(action);
		} catch (error) {
			this.#reportIoFailed(error, actionPathOf(action));
			this.#engine.ioFailed(action.operation);
			return;
		}
		this.#engine.ioCompleted(action.operation);
	}
	/** I/O の失敗を、原因の分かる形で利用者へ知らせる */
	#reportIoFailed(error, path) {
		try {
			this.#listener.onIoFailed?.(error, path);
		} catch {}
	}
	/**
	* 削除を、ほかの I/O と並行して進める
	*
	* 削除は読み取りのリースが解放されるまで待つ。待っている間も書き込みや読み取りを
	* 進められるよう、処理をポンプから切り離す。削除するファイルは以後書き込まれない。
	*/
	#startDelete(action) {
		const task = this.#deleteInBackground(action);
		this.#backgroundDeletes.add(task);
		this.#trackDelete(task);
	}
	/** 削除の完了を待ち、通知の取り出しと次の処理の開始を行う */
	async #trackDelete(task) {
		try {
			await task;
		} finally {
			this.#backgroundDeletes.delete(task);
			this.#drainNotifications();
			this.#schedule();
		}
	}
	/** 削除を実行し、結果をエンジンへ通知する。例外は投げない */
	async #deleteInBackground(action) {
		try {
			await this.#deleteGuard(() => action.kind === "delete" ? this.#storage.delete(action.path) : this.#storage.deleteDirectory(action.path));
		} catch (error) {
			this.#reportIoFailed(error, action.path);
			if (this.#fatal === void 0) this.#engine.ioFailed(action.operation);
			return;
		}
		if (this.#fatal === void 0) this.#engine.ioCompleted(action.operation);
	}
	/** ファイルの列挙以外の I/O 操作をストレージで実行する */
	async #perform(action) {
		switch (action.kind) {
			case "create":
				await this.#storage.create(action.path);
				return;
			case "write":
				if (action.offset > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`offset is too large: expected at most ${Number.MAX_SAFE_INTEGER}, actual=${action.offset}`);
				await this.#storage.write(action.path, Number(action.offset), action.bytes);
				return;
			case "sync":
				await this.#storage.sync(action.path);
				return;
			case "rename": await this.#storage.rename(action.from, action.to);
		}
	}
	/** エンジンからの通知をすべて取り出して処理する */
	#drainNotifications() {
		for (;;) {
			const notification = this.#engine.pollNotification();
			if (notification === void 0) return;
			try {
				switch (notification.kind) {
					case "ready":
					case "recoveryFailed":
						this.#recovery = notification;
						break;
					case "segmentSealed": break;
					case "segmentFailed":
						this.#listener.onSegmentFailed(notification.path, notification.lostRows);
						break;
					case "commitCompleted":
						this.#commits.get(notification.commit)?.resolve();
						this.#commits.delete(notification.commit);
						break;
					case "commitFailed":
						this.#commits.get(notification.commit)?.reject(/* @__PURE__ */ new Error("commit failed: some rows were lost because of an I/O failure"));
						this.#commits.delete(notification.commit);
						break;
					case "compactionCompleted":
					case "compactionFailed":
					case "compactionCancelledByRetention":
						this.#settleCompaction(notification);
						break;
					case "partitionDropped":
						this.#listener.onPartitionDropped?.(notification);
						break;
					case "partitionDropFailed": this.#listener.onPartitionDropFailed?.(notification);
				}
			} catch {}
		}
	}
};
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
/** テーブル種別とスキーマの照合に使う文字列表現。partition spec は含めない */
function tableSchemaDefinitionOf(request) {
	return JSON.stringify(tableSchemaDefinitionPartsOf(request));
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
const MAX_U32$1 = 4294967295n;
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
		if (value > MAX_U32$1) return;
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
// src/encryption/compact.ts
const I16 = 4;
const I32 = 5;
const I64 = 6;
const LIST = 9;
const STRUCT = 12;
function check(valid) {
	if (!valid) throw new Error("invalid parquet encryption format");
}
function join(parts) {
	const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.byteLength;
	}
	return bytes;
}
/** サイズ、位置、序数はすべて非負。ZigZag では最下位ビットが 0 になる */
function encodeInteger(value) {
	let remaining = value * 2;
	check(value >= 0 && Number.isSafeInteger(remaining));
	const bytes = [];
	while (remaining >= 128) {
		bytes.push(remaining % 128 + 128);
		remaining = Math.floor(remaining / 128);
	}
	return Uint8Array.of(...bytes, remaining);
}
/**
* 入力順にフィールドを読みながら、置換する区間だけを記録する。
* 出力位置はページの処理後に決まるため、整数の再エンコードは finish まで遅らせる。
*/
var CompactEditor = class {
	#bytes;
	#parts = [];
	#offset = 0;
	#copied = 0;
	constructor(bytes) {
		this.#bytes = bytes;
	}
	get offset() {
		return this.#offset;
	}
	#byte() {
		const value = this.#bytes[this.#offset++];
		check(value !== void 0);
		return value;
	}
	#varint() {
		let value = 0;
		for (let scale = 1; scale <= Number.MAX_SAFE_INTEGER; scale *= 128) {
			const byte = this.#byte();
			value += (byte & 127) * scale;
			check(Number.isSafeInteger(value));
			if (byte < 128) return value;
		}
		throw new Error("invalid parquet varint");
	}
	#list() {
		const header = this.#byte();
		const type = header & 15;
		const count = header >> 4 === 15 ? this.#varint() : header >> 4;
		check((type === STRUCT || type === I32 || type === 8) && count <= this.#bytes.length - this.#offset);
		return {
			type,
			count
		};
	}
	/** フィールドの上位 4 ビットは直前の ID との差。VARIANT のように ID を別に書く場合もある */
	#field(previous) {
		const header = this.#byte();
		const delta = header >> 4;
		const id = delta === 0 ? this.#varint() / 2 : previous + delta;
		check(Number.isInteger(id) && id > previous && id <= 32767);
		return {
			id,
			type: header & 15
		};
	}
	#skip(type, depth) {
		check(depth <= 16);
		switch (type) {
			case 1:
			case 2: return;
			case 3:
				this.#byte();
				return;
			case I16:
			case I32:
			case I64:
				this.#varint();
				return;
			case 8: {
				const length = this.#varint();
				check(length <= this.#bytes.length - this.#offset);
				this.#offset += length;
				return;
			}
			case LIST: {
				const list = this.#list();
				for (let index = 0; index < list.count; index += 1) this.#skip(list.type, depth + 1);
				return;
			}
			case STRUCT:
				this.end(0, depth + 1);
				return;
			default: throw new Error("unsupported parquet field type");
		}
	}
	/** 構造体の残りを読み飛ばし、終端の STOP を消費する */
	end(previous, depth = 0) {
		let last = previous;
		while (this.#bytes[this.#offset] !== 0) {
			const field = this.#field(last);
			this.#skip(field.type, depth);
			last = field.id;
		}
		this.#offset += 1;
	}
	/** 指定したフィールドまで読み進める。Ake は ID の昇順に書く */
	#seek(previous, id, type) {
		let last = previous;
		while (this.#bytes[this.#offset] !== 0) {
			const field = this.#field(last);
			if (field.id === id) {
				check(field.type === type);
				return;
			}
			check(field.id < id);
			this.#skip(field.type, 0);
			last = field.id;
		}
		throw new Error("missing parquet field");
	}
	/** 省略可能なフィールドの有無を、読み取り位置を進めずに調べる */
	nextIs(previous, id) {
		if (this.#bytes[this.#offset] === 0) return false;
		const start = this.#offset;
		const field = this.#field(previous);
		this.#offset = start;
		return field.id === id;
	}
	/** ローグループと列のリスト。追加認証データの序数は非負の i16 に収まる必要がある */
	structList(id) {
		this.#seek(0, id, LIST);
		const { type, count } = this.#list();
		check(type === STRUCT && count <= 32768);
		return count;
	}
	struct(id) {
		this.#seek(0, id, STRUCT);
	}
	/** ページヘッダーの整数は i32、Footer にあるサイズと位置は i64 */
	integer(previous, id, type) {
		this.#seek(previous, id, type === "i32" ? I32 : I64);
		const start = this.#offset;
		const value = this.#varint() / 2;
		check(Number.isInteger(value) && (type === "i64" || value <= 0x7fffffff));
		const field = { value };
		this.#replace(start, field);
		return field;
	}
	#replace(start, replacement) {
		this.#parts.push(this.#bytes.subarray(this.#copied, start), replacement);
		this.#copied = this.#offset;
	}
	/** 構造体の末尾のフィールドを追加、または内容を照合してから取り除く */
	suffix(field, remove) {
		const start = this.#offset;
		if (remove) check(field.every((byte) => this.#byte() === byte));
		this.#replace(start, remove ? /* @__PURE__ */ new Uint8Array() : field);
		check(this.#byte() === 0);
	}
	finish() {
		const parts = this.#parts.map((part) => part instanceof Uint8Array ? part : encodeInteger(part.value));
		parts.push(this.#bytes.subarray(this.#copied, this.#offset));
		return join(parts);
	}
};
/** ページ本体の長さだけを変更する。値が可変長なので、ヘッダーの長さ自体も変わり得る */
function rewriteHeader(bytes, dictionary, delta) {
	const editor = new CompactEditor(bytes.subarray(0, 64));
	check(editor.integer(0, 1, "i32").value === (dictionary ? 2 : 0));
	const uncompressed = editor.integer(1, 2, "i32").value;
	const size = editor.integer(2, 3, "i32");
	const compressed = size.value;
	size.value += delta;
	check(size.value >= 0 && size.value <= 0x7fffffff);
	editor.end(3);
	return {
		header: editor.finish(),
		consumed: editor.offset,
		compressed,
		uncompressed
	};
}
const FOOTER_KEY = Uint8Array.of(92, 28, 0, 0);
/**
* Footer が示す順にページの出力サイズを求め、各列とローグループの位置を更新する。
* Ake の各列は、任意の辞書ページと 1 つのデータページが隙間なく並ぶ。
*/
async function rewriteFooter(footer, footerOffset, decrypt, transform) {
	const editor = new CompactEditor(footer);
	let input = 4;
	let output = 4;
	const groups = editor.structList(4);
	for (let group = 0; group < groups; group += 1) {
		const groupStart = output;
		let groupSize = 0;
		const columns = editor.structList(1);
		for (let column = 0; column < columns; column += 1) {
			editor.struct(3);
			const uncompressed = editor.integer(0, 6, "i64");
			const compressed = editor.integer(6, 7, "i64");
			const data = editor.integer(7, 9, "i64");
			const dictionary = editor.nextIs(9, 11) ? editor.integer(9, 11, "i64") : void 0;
			editor.end(dictionary === void 0 ? 9 : 11);
			editor.suffix(FOOTER_KEY, decrypt);
			const end = input + compressed.value;
			check((dictionary?.value ?? data.value) === input && data.value < end && end <= footerOffset);
			const columnStart = output;
			let columnSize = 0;
			if (dictionary !== void 0) {
				check(input < data.value);
				dictionary.value = output;
				const size = await transform({
					start: input,
					end: data.value,
					group,
					column,
					dictionary: true
				});
				output += size.compressed;
				columnSize += size.uncompressed;
			}
			const size = await transform({
				start: data.value,
				end,
				group,
				column,
				dictionary: false
			});
			data.value = output;
			output += size.compressed;
			input = end;
			compressed.value = output - columnStart;
			uncompressed.value = columnSize + size.uncompressed;
			groupSize += uncompressed.value;
		}
		editor.integer(1, 2, "i64").value = groupSize;
		if (columns > 0) editor.integer(2, 5, "i64").value = groupStart;
		editor.integer(columns > 0 ? 5 : 2, 6, "i64").value = output - groupStart;
		editor.suffix(Uint8Array.of(20, ...encodeInteger(group)), decrypt);
	}
	editor.end(4);
	check(editor.offset === footer.length && input === footerOffset);
	return {
		footer: editor.finish(),
		offset: output
	};
}
// src/encryption/parquet.ts
const PLAIN = new TextEncoder().encode("PAR1");
const ENCRYPTED = new TextEncoder().encode("PARE");
const MODULE_OVERHEAD = 32;
const FILE_ID_BYTES = 8;
const MAX_U32 = 0xffffffff;
const MAX_ORDINAL = 32767;
/** FileCryptoMetaData の encryption_algorithm.AES_GCM_V1.aad_file_unique だけを書く */
function cryptoMetadata(id) {
	const firstStruct = 28;
	return Uint8Array.of(firstStruct, firstStruct, 40, FILE_ID_BYTES, ...id, 0, 0, 0);
}
function lengthBytes(length) {
	check(length <= MAX_U32);
	const bytes = /* @__PURE__ */ new Uint8Array(4);
	new DataView(bytes.buffer).setUint32(0, length, true);
	return bytes;
}
function lengthOf(bytes, offset) {
	check(offset + 4 <= bytes.length);
	return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true);
}
/** モジュールを出力先に直接書く。長さにはモジュールごとの Nonce と認証タグを含める */
async function sealInto(output, offset, key, aad, bytes) {
	const [iv, encrypted] = await encrypt(key, aad, bytes);
	output.set(lengthBytes(iv.length + encrypted.length), offset);
	output.set(iv, offset + 4);
	output.set(encrypted, offset + 4 + iv.length);
	const end = offset + 4 + iv.length + encrypted.length;
	encrypted.buffer.transfer(0);
	return end;
}
/** 必ずモジュールの終端を照合してから認証する。余分なバイトも受け付けない */
function unseal(key, aad, bytes) {
	check(bytes.length >= MODULE_OVERHEAD && lengthOf(bytes, 0) === bytes.length - 4);
	return decrypt(key, aad, bytes.subarray(4));
}
/** 先頭と末尾の Magic を照合し、Footer の開始位置を求める */
function footerOffset(bytes, magic) {
	check(bytes.length >= 12 && bytes.length <= MAX_U32);
	const first = bytes.subarray(0, 4);
	const trailer = bytes.length - 8;
	const tail = bytes.subarray(trailer, bytes.length);
	check(magic.every((byte, index) => first[index] === byte && tail[4 + index] === byte));
	const start = trailer - lengthOf(tail, 0);
	check(start >= 4);
	return start;
}
/** ファイル識別子に、モジュール種別、ローグループと列の序数、データページの序数を続ける */
function pageAad(id, page, header) {
	check(page.group >= 0 && page.group <= MAX_ORDINAL && page.column >= 0 && page.column <= MAX_ORDINAL);
	const aad = new Uint8Array(FILE_ID_BYTES + (page.dictionary ? 5 : 7));
	aad.set(id);
	const type = page.dictionary ? 3 : 2;
	aad[FILE_ID_BYTES] = header ? type + 2 : type;
	const view = new DataView(aad.buffer, 9);
	view.setInt16(0, page.group, true);
	view.setInt16(2, page.column, true);
	return aad;
}
/**
* 平文のページ 1 つを、ヘッダーと本体に分けて暗号化する。
*
* 出力するバイト列と、Footer に書く圧縮後・圧縮前のサイズを返す。サイズには
* ヘッダーのモジュールも含むが、本体の暗号化で増えた分は含めない。
*/
async function sealPage(key, id, position, plain) {
	const { header, consumed, compressed, uncompressed } = rewriteHeader(plain.subarray(0, Math.min(64, plain.length)), position.dictionary, MODULE_OVERHEAD);
	check(consumed + compressed === plain.length);
	const bytes = new Uint8Array(header.length + MODULE_OVERHEAD + compressed + MODULE_OVERHEAD);
	let offset = await sealInto(bytes, 0, key, pageAad(id, position, true), header);
	offset = await sealInto(bytes, offset, key, pageAad(id, position, false), plain.subarray(consumed));
	check(offset === bytes.length);
	return {
		bytes,
		compressed: header.length + MODULE_OVERHEAD + compressed + MODULE_OVERHEAD,
		uncompressed: header.length + MODULE_OVERHEAD + uncompressed
	};
}
/** 暗号化の情報、暗号化した Footer、その長さ、末尾の Magic を作る */
async function sealFooter(key, id, footer) {
	const metadata = cryptoMetadata(id);
	const module = new Uint8Array(footer.length + MODULE_OVERHEAD);
	check(await sealInto(module, 0, key, Uint8Array.of(...id, 0), footer) === module.length);
	const length = metadata.length + module.length;
	return {
		chunks: [
			metadata,
			module,
			join([lengthBytes(length), ENCRYPTED])
		],
		length
	};
}
/** 平文のページを 1 つ読み取る。ページとして読めない場合は undefined を返す */
function readPage(bytes, offset) {
	const prefix = bytes.subarray(offset, Math.min(offset + 64, bytes.length));
	let kind;
	try {
		kind = new CompactEditor(prefix).integer(0, 1, "i32").value;
	} catch {
		return;
	}
	if (kind !== 0 && kind !== 2) return;
	const dictionary = kind === 2;
	let compressed;
	let consumed;
	try {
		({compressed, consumed} = rewriteHeader(prefix, dictionary, MODULE_OVERHEAD));
	} catch {
		return;
	}
	const end = offset + consumed + compressed;
	if (end > bytes.length) return;
	return {
		end,
		dictionary
	};
}
/**
* ローグループ単位で届く平文を、ページごとに暗号化して返す。
*
* エンジンは 1 回の書き込みで 1 つのローグループ (最後はローグループと Footer) を
* 渡す。そのため書き込みの先頭でローグループの序数を進め、ページの並びから列の
* 序数を求める。求めた序数が正しいかは、Footer が届いた時点で rewriteFooter に
* 照合させる。セグメント全体を保持せず、ページ 1 つ分だけを余分に確保する。
*/
var ParquetEncryptor = class {
	#key;
	#id = crypto.getRandomValues(new Uint8Array(FILE_ID_BYTES));
	/** ページとして確定していない平文。最後は Footer と末尾の長さ、Magic になる */
	#rest;
	/** 受け取った平文のバイト数 */
	#plaintextBytes = 0;
	/** 出力した暗号文のバイト数 */
	#outputBytes = 0;
	/** Footer の書き換えに使う、暗号化したページの情報 */
	#pages = [];
	/** これまでに受け取ったローグループの数 */
	#groups = 0;
	#group = -1;
	#column = -1;
	/** 直前のページが、現在の列の辞書ページだったかどうか */
	#dictionarySeen = false;
	#finished = false;
	constructor(key) {
		this.#key = key;
	}
	/** 受け取った平文のバイト数。書き込みの位置を照合するために使う */
	get plaintextBytes() {
		return this.#plaintextBytes;
	}
	/** 1 つのローグループ (最後はローグループと Footer) を変換し、暗号文を返す */
	async push(bytes) {
		if (this.#finished) throw new Error("encrypted parquet is already finished");
		const buffered = this.#rest;
		const start = this.#plaintextBytes - (buffered?.length ?? 0);
		const data = buffered === void 0 ? bytes : join([buffered, bytes]);
		this.#rest = void 0;
		const chunks = [];
		let offset = 0;
		if (start === 0) {
			check(data.length >= ENCRYPTED.length && PLAIN.every((byte, index) => data[index] === byte));
			chunks.push(ENCRYPTED);
			this.#outputBytes += ENCRYPTED.length;
			offset = ENCRYPTED.length;
		}
		let first = true;
		for (;;) {
			const page = readPage(data, offset);
			if (page === void 0) break;
			if (first) {
				this.#group = this.#groups;
				this.#groups += 1;
				this.#column = -1;
				this.#dictionarySeen = false;
				first = false;
			}
			if (page.dictionary) {
				this.#column += 1;
				this.#dictionarySeen = true;
			} else {
				if (!this.#dictionarySeen) this.#column += 1;
				this.#dictionarySeen = false;
			}
			const position = {
				group: this.#group,
				column: this.#column,
				dictionary: page.dictionary
			};
			const sealed = await sealPage(this.#key, this.#id, position, data.subarray(offset, page.end));
			this.#pages.push({
				...position,
				start: start + offset,
				compressed: sealed.compressed,
				uncompressed: sealed.uncompressed
			});
			chunks.push(sealed.bytes);
			this.#outputBytes += sealed.bytes.length;
			offset = page.end;
		}
		this.#plaintextBytes = start + data.length;
		if (offset < data.length) this.#rest = new Uint8Array(data.subarray(offset));
		return chunks;
	}
	/** Footer を書き換えて末尾まで出力し、暗号文の総バイト数を返す */
	async finish() {
		if (this.#finished) throw new Error("encrypted parquet is already finished");
		this.#finished = true;
		const region = this.#rest;
		if (region === void 0 || region.length < 12) throw new Error("encrypted parquet footer is missing");
		const trailer = region.length - 8;
		check(PLAIN.every((byte, index) => region[trailer + 4 + index] === byte));
		check(lengthOf(region, trailer) === trailer);
		const pagesEnd = this.#plaintextBytes - region.length;
		let index = 0;
		const layout = await rewriteFooter(region.subarray(0, trailer), pagesEnd, false, (page) => {
			const record = this.#pages[index];
			index += 1;
			check(record !== void 0 && page.start === record.start && page.group === record.group && page.column === record.column && page.dictionary === record.dictionary);
			return {
				compressed: record.compressed,
				uncompressed: record.uncompressed
			};
		});
		check(index === this.#pages.length && layout.offset === this.#outputBytes);
		const { chunks, length } = await sealFooter(this.#key, this.#id, layout.footer);
		return {
			chunks,
			size: layout.offset + length + 8
		};
	}
};
/**
* 暗号化したセグメントを復号する。
*
* 先に Footer を認証し、その配置に従って全ページを認証してから平文を返す。
* `Uint8Array` を渡した場合は入力を書き換えず、復号したバイト列を新しく確保する。
* `Blob` を渡した場合は、読み込んだ専用のバッファを先頭から平文で上書きする。
*/
async function decryptParquet(source, key) {
	const bytes = source instanceof Uint8Array ? source : new Uint8Array(await source.arrayBuffer());
	const start = footerOffset(bytes, ENCRYPTED);
	const id = bytes.subarray(start + 4, start + 4 + FILE_ID_BYTES);
	const metadata = cryptoMetadata(id);
	check(id.length === FILE_ID_BYTES && metadata.every((byte, index) => bytes[start + index] === byte));
	const footer = await unseal(key, Uint8Array.of(...id, 0), bytes.subarray(start + metadata.length, -8));
	const output = source instanceof Uint8Array ? new Uint8Array(bytes.length) : bytes;
	output.set(PLAIN);
	let offset = PLAIN.length;
	const layout = await rewriteFooter(footer, start, true, async (page) => {
		const input = bytes.subarray(page.start, page.end);
		const end = 4 + lengthOf(input, 0);
		check(end <= input.length && end <= 96);
		const opened = await unseal(key, pageAad(id, page, true), input.subarray(0, end));
		const { header, consumed, compressed, uncompressed } = rewriteHeader(opened, page.dictionary, -32);
		check(consumed === opened.length && end + compressed === input.length);
		const body = await unseal(key, pageAad(id, page, false), input.subarray(end));
		check(offset + header.length + body.length <= page.end);
		output.set(header, offset);
		output.set(body, offset + header.length);
		const size = header.length + body.length;
		offset += size;
		body.buffer.transfer(0);
		return {
			compressed: size,
			uncompressed: header.length + uncompressed
		};
	});
	const end = layout.offset + layout.footer.length;
	check(offset === layout.offset && end + 8 <= output.length);
	output.set(layout.footer, offset);
	output.set(lengthBytes(layout.footer.length), end);
	output.set(PLAIN, end + 4);
	return output.subarray(0, end + 8);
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
new TextEncoder();
/** 例外をメッセージの文字列にする */
function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
/**
* 例外の名前を取り出す
*
* ブラウザの `DOMException` は、`Error` ではなくても `name` に種類を持つ。
* 容量不足は `QuotaExceededError` として判別できる。
*/
function nameOf(error) {
	if (typeof error === "object" && error !== null) {
		const name = Reflect.get(error, "name");
		if (typeof name === "string" && name !== "") return name;
	}
	return "Error";
}
// src/worker.ts
/** 起動済みのエンジンと異なるリテンションが明示された */
var RetentionConflictError = class extends Error {
	name = "RetentionConflictError";
};
/**
* 共有しているエンジンの既存の登録を、受け取ったスキーマで広げられない
*
* 同じテーブル種別で、末尾へのカラム追加になっていない場合と、末尾へのカラム追加で
* NULL を許容しないカラムに既定値が無い場合に投げる。エンジンは変更しない。
*/
var SchemaMismatchRequestError = class extends Error {
	name = "SchemaMismatchRequestError";
};
/**
* 共有しているエンジンの既存の登録と、受け取った partition spec が違う
*
* スキーマの不一致とは区別する。エンジンは変更しない。
*/
var PartitionSpecMismatchRequestError = class extends Error {
	name = "PartitionSpecMismatchRequestError";
};
/**
* 共有しているエンジンに、同じ名前の別の種別のテーブルが登録されている
*
* スカラーカラムのテーブルと JSON テーブルは、同じ名前で共存できない。スキーマや
* partition spec の不一致とは区別できるよう、専用のエラーにする。エンジンは変更しない。
*/
var TableKindMismatchRequestError = class extends Error {
	name = "TableKindMismatchRequestError";
};
/** 開いているストア。開いているタブがない間は undefined */
let store;
/** タブへメッセージを送る */
function respond(port, response) {
	port.postMessage(response);
}
/** ストレージの I/O の失敗を、開いているすべてのタブへ知らせる */
function reportStorageError(clients, error, path) {
	const event = {
		type: "storageError",
		name: nameOf(error),
		message: messageOf(error),
		path
	};
	for (const client of clients.keys()) respond(client, event);
}
/** エンジンを起動し、ストアを開く */
async function start(request, retention, encryption) {
	const response = await fetch(request.wasmUrl);
	if (!response.ok) throw new Error(`wasm could not be fetched: url=${request.wasmUrl}, status=${response.status}`);
	const wasm = await response.arrayBuffer();
	const storage = await OpfsStorage.open(request.directory);
	const { options } = request;
	try {
		await (request.icebergCatalogName === void 0 ? storage.bindEncryption(encryption) : storage.bindIcebergCatalog(request.icebergCatalogName, encryption));
	} catch (error) {
		try {
			await storage.close();
		} catch {}
		throw error;
	}
	const clients = /* @__PURE__ */ new Map();
	const snapshotLock = snapshotLockName(request.directory);
	const deleteGuard = (operation) => navigator.locks.request(snapshotLock, { mode: "exclusive" }, operation);
	const wallMs = Date.now() + request.initialWallOffsetMs;
	const monotonicMs = Math.floor(performance.now());
	const clockOffset = { ms: 0 };
	const engineOptions = {
		...options,
		initialClock: {
			wallMs,
			monotonicMs
		},
		keepSupersededSegments: request.keepSupersededSegments,
		...retention === void 0 ? {} : { retention }
	};
	const { runner, startupExpiryCandidates } = await EngineRunner.start(wasm, storage, engineOptions, {
		onSegmentFailed: (path, lostRows) => {
			for (const client of clients.keys()) respond(client, {
				type: "dropped",
				table: "",
				rows: Number(lostRows),
				reason: `segment was discarded because of an I/O failure: path=${path}`
			});
		},
		onIoFailed: (error, path) => {
			reportStorageError(clients, error, path);
		},
		onPartitionDropped: (dropped) => {
			for (const client of clients.keys()) respond(client, {
				type: "retentionDrop",
				table: dropped.table,
				segments: dropped.segments,
				bytes: dropped.bytes,
				droppedBeforeMs: dropped.partitionEndMs
			});
		},
		onPartitionDropFailed: (failed) => {
			for (const client of clients.keys()) respond(client, {
				type: "retentionDropFailed",
				table: failed.table,
				segments: failed.segments,
				bytes: failed.bytes,
				droppedBeforeMs: failed.partitionEndMs
			});
		}
	}, deleteGuard);
	const timer = setInterval(() => {
		try {
			runner.tick(performance.now() + clockOffset.ms);
		} catch (error) {
			clearInterval(timer);
			runner.fail(/* @__PURE__ */ new Error(`engine tick failed: ${messageOf(error)}`));
		}
	}, request.tickIntervalMs);
	return {
		directory: request.directory,
		runner,
		storage,
		options,
		retention,
		startupExpiryCandidates,
		tickIntervalMs: request.tickIntervalMs,
		snapshotLock,
		keepSupersededSegments: request.keepSupersededSegments,
		icebergSettings: request.icebergSettings,
		icebergCatalogName: request.icebergCatalogName,
		clock: {
			wallMs,
			monotonicMs
		},
		clockOffset,
		timer,
		clients,
		tables: /* @__PURE__ */ new Map(),
		compactionQueue: Promise.resolve(),
		closed: false
	};
}
/**
* 後から開くタブの設定が、起動済みのエンジンの設定と同じであることを確かめる
*
* エンジンの設定は、起動した後には変えられない。違う設定を黙って無視すると、タブは自分の
* 設定で動いていると誤解するため、エラーにする。
*/
function ensureSameOptions(current, request) {
	const expected = {
		...current.options,
		directory: current.directory,
		tickIntervalMs: current.tickIntervalMs,
		keepSupersededSegments: current.keepSupersededSegments
	};
	const actual = {
		...request.options,
		directory: request.directory,
		tickIntervalMs: request.tickIntervalMs,
		keepSupersededSegments: request.keepSupersededSegments
	};
	const different = Object.keys(expected).filter((key) => expected[key] !== actual[key]);
	if (different.length > 0) {
		const details = different.map((key) => `${key}: expected=${String(expected[key])}, actual=${String(actual[key])}`).join("; ");
		throw new Error(`store is already open with different options: ${details}`);
	}
}
/**
* Iceberg の設定を、起動済みのエンジンに束縛し、以後の接続と照合する
*
* Iceberg を使わない接続は照合に加えない。同じエンジンを共有する接続には、Iceberg の
* ストアと、同じディレクトリを直接扱う生のストアが混ざるためである。最初に Iceberg の
* 設定を持つ接続が来たときに束縛し、それ以降は同じ値だけを受け付ける。違う設定を黙って
* 受け入れると、同じストアのファイルを別の基準で期限切れにしてしまう。
*/
function bindIcebergSettings(current, request) {
	const requested = request.icebergSettings;
	if (requested === void 0) return;
	if (current.icebergSettings === void 0) {
		current.icebergSettings = requested;
		return;
	}
	if (current.icebergSettings !== requested) throw new Error(`store is already open with different iceberg settings: expected=${current.icebergSettings}, actual=${requested}`);
}
/**
* このディレクトリが、指定した Iceberg のカタログのものであることを確かめる
*
* 生のストアとして先に起動した場合も、最初に Iceberg の接続が来た時点で確かめて記録する。
* ストアの排他は、エンジンが起動している間ずっとこのワーカーが保持しているため、この
* 検査の間に別のカタログの GC が同じディレクトリを削除することはない。
*
* 一度確かめた後は、同じカタログの接続では名前を読み直さない。鍵は接続ごとに照合する。
*/
async function bindIcebergCatalog(current, request, encryption) {
	const catalogName = request.icebergCatalogName;
	if (catalogName === void 0 || current.icebergCatalogName === catalogName) {
		await current.storage.bindEncryption(encryption);
		return;
	}
	await current.storage.bindIcebergCatalog(catalogName, encryption);
	current.icebergCatalogName = catalogName;
}
/**
* タブがいなくなったら、そのタブを切り離す
*
* タブは、開いている間、自分だけが知っている名前のロックを保持している。閉じるか、
* 読み込み直すか、異常終了すると、ロックは解放される。同じ名前のロックを要求しておくと、
* そのときに取得できる。ポートには、相手がいなくなったことを確実に知る手段がない。
*/
function watchClient(port, clientLock) {
	const watch = async () => {
		try {
			await navigator.locks.request(clientLock, () => {
				enqueue(() => detachSilently(port));
			});
		} catch {}
	};
	watch();
}
/**
* テスト用に時計を進める
*
* エンジンの単調時計を進め、パーティションの切り替えと保持期間によるドロップを進める。
* 公開 API には出さず、E2E テストからだけ使う。
*/
async function advanceClock(current, request) {
	if (!Number.isSafeInteger(request.ms) || request.ms < 0) throw new RangeError(`invalid clock advance: expected a non-negative safe integer`);
	current.clockOffset.ms += request.ms;
	current.runner.tick(performance.now() + current.clockOffset.ms);
	await current.runner.pump();
	return { kind: "done" };
}
/** ストアを開く。エンジンが起動済みであれば、それを共有する */
async function open(port, request) {
	if (request.protocolVersion !== 22) throw new Error("incompatible store worker: reload the application with matching assets");
	if (store?.clients.has(port) === true) throw new Error("store is already open in this tab");
	const bytes = request.encryption;
	let encryption;
	try {
		encryption = bytes === void 0 ? void 0 : await importEncryptionKey(bytes);
	} finally {
		bytes?.fill(0);
	}
	const retention = request.retention === false ? void 0 : request.retention;
	if (store === void 0) store = await start(request, retention, encryption);
	else {
		ensureSameOptions(store, request);
		const expected = JSON.stringify(store.retention ?? false);
		const actual = JSON.stringify(retention ?? false);
		if (request.retention !== void 0 && expected !== actual) throw new RetentionConflictError(`store retention differs from the already open store: expected=${expected}, actual=${actual}`);
		await bindIcebergCatalog(store, request, encryption);
		bindIcebergSettings(store, request);
	}
	store.clients.set(port, /* @__PURE__ */ new Set());
	watchClient(port, request.clientLock);
	return {
		kind: "opened",
		protocolVersion: 22,
		startupExpiryCandidates: store.startupExpiryCandidates,
		retention: store.retention
	};
}
/** タブが開いているストアを返す。開いていなければ例外を投げる */
function openStore(port) {
	if (store?.clients.has(port) !== true) throw new Error("store is not open");
	return store;
}
/** パーティションを省略したときの、既定の時間 transform */
const DEFAULT_PARTITION = [{ transform: "hour" }];
/**
* 登録済みのスカラーカラムのテーブルと、登録しようとしている partition spec の履歴が
* 同じであることを確かめる
*
* 現在の spec だけでなく、spec の履歴全体と現在の spec ID を照合する。現在の spec が
* 同じでも履歴が違うテーブルは、古いデータの spec ID を説明できないため、別の定義として
* 拒否する。スキーマの不一致とは区別できるよう、専用のエラーにする。スキーマの不一致と
* partition spec の不一致が同時にある場合は、呼び出し側がスキーマの不一致を先に判定する。
* この関数は、スキーマの不一致が無いことを確かめた後で呼ばれる。
*
* JSON テーブルは partition spec を変更できず、登録し直すときも spec が同じであること
* だけを確かめるため、この関数は使わない。
*/
function ensureSamePartitionHistory(existing, partitions, defaultSpecId, name) {
	if (existing.defaultSpecId !== defaultSpecId || existing.partitions.length !== partitions.length) throw partitionSpecMismatch(name);
	for (const [index, existingSpec] of existing.partitions.entries()) {
		const requestedSpec = partitions[index];
		if (requestedSpec === void 0 || !isSamePartitionDefinition(existingSpec, requestedSpec)) throw partitionSpecMismatch(name);
	}
}
/**
* 登録済みの履歴が、依頼の履歴の先頭と一致することを確かめる
*
* カタログの履歴が別のタブによって末尾へ伸びた場合、既存の履歴は依頼の履歴の先頭と
* 一致し、現在の spec も変わらない。この場合は同じテーブルとして再利用し、登録の履歴
* だけを新しいものへ更新する。既存の spec が変わった場合や履歴が縮んだ場合は拒否する。
* エンジンの履歴はここでは変えない。現在の spec を変えずに履歴だけを足す操作を
* エンジンは持たないため、履歴がずれた状態で spec を変えようとしたときは、上位の
* ストアがエンジンの履歴との不一致として拒否する。
*/
function ensurePartitionHistoryExtends(existing, partitions, defaultSpecId, name) {
	if (existing.defaultSpecId !== defaultSpecId || existing.partitions.length > partitions.length) throw partitionSpecMismatch(name);
	for (const [index, existingSpec] of existing.partitions.entries()) {
		const requestedSpec = partitions[index];
		if (requestedSpec === void 0 || !isSamePartitionDefinition(existingSpec, requestedSpec)) throw partitionSpecMismatch(name);
	}
}
/**
* 登録の依頼から partition spec の履歴を組み立てる
*
* 履歴が省略された場合は、現在の spec だけの履歴として扱う。JSON テーブルは履歴を
* 持たないため、現在の spec だけの履歴にする。現在の spec ID が履歴の範囲にあり、
* 履歴の現在の spec が依頼の partition と一致することを確かめる。一致しない依頼で
* エンジンの履歴を作ると、metadata.json の default-spec-id と食い違うためである。
*/
function requestedPartitionHistory(request, partition) {
	if (request.type === "createJsonTable") return {
		specs: [partition],
		currentSpecId: 0
	};
	const specs = request.partitions ?? [partition];
	const currentSpecId = request.defaultSpecId ?? specs.length - 1;
	const current = specs[currentSpecId];
	if (!Number.isSafeInteger(currentSpecId) || current === void 0 || !isSamePartitionDefinition(current, partition)) throw new RangeError(`invalid partition spec history: table=${request.name}, defaultSpecId=${String(request.defaultSpecId)}, specs=${specs.length}`);
	return {
		specs,
		currentSpecId
	};
}
/** 登録済みのテーブルと、受け取った partition spec が違うことを伝えるエラーを作る */
function partitionSpecMismatch(name) {
	return new PartitionSpecMismatchRequestError(`partition spec does not match the engine: table=${name}`);
}
/** 登録済みのテーブルと、受け取ったスキーマが違うことを伝えるエラーを作る */
function schemaMismatch(name, missing = []) {
	return new SchemaMismatchRequestError(`schema does not match the engine: table=${name}${missing.length === 0 ? "" : `, missingDefaults=${JSON.stringify(missing)}`}`);
}
/** 共有しているエンジンに、同じ名前の別の種別のテーブルが登録されていることを伝える */
function tableKindMismatch(name) {
	return new TableKindMismatchRequestError(`table kind does not match the engine: table=${name}`);
}
/**
* テーブルを作る。同じ定義で、かつ fieldIds が共有エンジンの既存の ID と互換であれば何もしない
*
* 複数のタブが同じテーブルを使うためである。違う定義で作成済みの場合は、テーブル種別の
* 衝突、partition spec の不一致、スキーマの不一致を区別して拒否する。末尾へのカラム
* 追加でエンジンのスキーマを広げた場合は、その事実を真として返す。エンジンは旧スキーマの
* 開いているセグメントを確定させるため、高レベル API は commit 時にそのセグメントを
* 新しいスキーマで書き直す必要がある。
*
* スキーマの不一致と partition spec の不一致が同時にある場合は、スキーマの不一致を先に
* 返す。スキーマはテーブルの同一性を決める基本の定義であり、カタログとの照合もスキーマを
* 先に行うため、エンジンの登録との照合でも順序をそろえる。どちらの不一致でも、エンジンは
* 変更しない。定義が同じでも fieldIds が共有エンジンの現在の ID と互換でなければ、
* スキーマの不一致として拒否する。
*/
function createTable(current, request) {
	const definition = tableDefinitionOf(request);
	const schemaDefinition = tableSchemaDefinitionOf(request);
	const partition = request.partition ?? DEFAULT_PARTITION;
	const history = requestedPartitionHistory(request, partition);
	const existing = current.tables.get(request.name);
	const { fieldIds } = request;
	if (existing !== void 0) {
		if (existing.type !== request.type) throw tableKindMismatch(request.name);
		if (fieldIds !== void 0 && !compatibleFieldIds(current.runner.fieldIdsOf(request.name), fieldIds)) throw schemaMismatch(request.name);
		switch (request.type) {
			case "createTable": {
				if (existing.type !== "createTable") throw tableKindMismatch(request.name);
				if (existing.schemaDefinition === schemaDefinition) {
					ensurePartitionHistoryExtends(existing, history.specs, history.currentSpecId, request.name);
					if (existing.definition !== definition) throw partitionSpecMismatch(request.name);
					current.tables.set(request.name, {
						...existing,
						partition,
						partitions: history.specs,
						defaultSpecId: history.currentSpecId
					});
					return false;
				}
				if (!fieldsExtend(existing.fields, request.fields)) throw schemaMismatch(request.name);
				const missing = missingDefaultsOf(existing.fields, request.fields, (column) => request.defaults !== void 0 && hasDefaultValue(request.defaults, column));
				if (missing.length > 0) throw schemaMismatch(request.name, missing);
				ensureSamePartitionHistory(existing, history.specs, history.currentSpecId, request.name);
				current.runner.alterTable(request.name, fieldIds === void 0 ? request.fields : registrationFieldsOf(request.fields, fieldIds));
				current.tables.set(request.name, {
					type: "createTable",
					definition,
					schemaDefinition,
					fields: request.fields,
					extensionDefaults: mergeDefaults(existing.extensionDefaults ?? {}, request.defaults ?? {}),
					partition,
					partitions: history.specs,
					defaultSpecId: history.currentSpecId
				});
				return true;
			}
			case "createJsonTable":
				if (existing.definition === definition) return false;
				if (existing.schemaDefinition !== schemaDefinition) throw schemaMismatch(request.name);
				throw partitionSpecMismatch(request.name);
		}
	}
	if (request.type === "createTable") {
		const fields = fieldIds === void 0 ? request.fields : registrationFieldsOf(request.fields, fieldIds);
		if (request.partitions === void 0) current.runner.createTable(request.name, fields, partition, fieldIds?.partitionColumnId);
		else current.runner.createTableWithHistory(request.name, fields, request.partitions, history.currentSpecId, fieldIds?.partitionColumnId);
		current.tables.set(request.name, {
			type: "createTable",
			definition,
			schemaDefinition,
			fields: request.fields,
			partition,
			partitions: history.specs,
			defaultSpecId: history.currentSpecId
		});
	} else {
		current.runner.createJsonTable(request.name, request.columns, request.payload, request.shredded, partition, fieldIds?.fields.map((field) => field.id), fieldIds?.partitionColumnId);
		current.tables.set(request.name, {
			type: "createJsonTable",
			definition,
			schemaDefinition,
			...request.partition === void 0 ? {} : { partition }
		});
	}
	return false;
}
/**
* テーブルの partition spec を変更する
*
* エンジンは開いているセグメントを確定し、以降の追加を新しい spec で書く。同じワーカーを
* 共有するタブのために、登録している現在の spec も新しいものへ置き換える。
*/
function alterPartition(current, request) {
	const existing = current.tables.get(request.name);
	if (existing === void 0) throw new RangeError(`unknown table: name=${request.name}`);
	const specId = current.runner.alterPartition(request.name, request.partition);
	if (existing.type === "createTable") {
		const history = current.runner.partitionSpecs(request.name);
		if (history.currentSpecId !== specId) throw new Error(`partition spec history changed unexpectedly: table=${request.name}, expected=${specId}, actual=${history.currentSpecId}`);
		current.tables.set(request.name, {
			...existing,
			definition: tableDefinitionOf({
				type: "createTable",
				name: request.name,
				fields: existing.fields,
				partition: request.partition
			}),
			partition: request.partition,
			partitions: history.specs,
			defaultSpecId: history.currentSpecId
		});
	}
	return specId;
}
/**
* 手動のコンパクションと書き換えを、依頼された順に 1 つずつ実行する
*
* エンジンは進行中のコンパクションの完了を待つ処理を共有するため、別の依頼が進行中に
* 来ると、その依頼の結果を自分の結果として受け取ることがある。共有しているワーカーでは
* 別のタブからも依頼が来るため、ワーカーで直列化し、それぞれの依頼が自分の結果だけを
* 受け取るようにする。
*/
async function serializeCompaction(current, operation) {
	const previous = current.compactionQueue;
	const { promise: release, resolve } = Promise.withResolvers();
	current.compactionQueue = (async () => {
		await previous;
		await release;
	})();
	await previous;
	try {
		return await operation();
	} finally {
		resolve();
	}
}
/**
* テーブルの partition spec の履歴と、現在の spec ID を返す
*
* エンジンはタブ間で共有されるため、別のタブが spec を変更すると、このタブが持つ履歴は
* 古くなる。カタログを更新する側が、エンジンを変更する前に照合するために使う。
*/
function partitionSpecs(current, request) {
	return current.runner.partitionSpecs(request.name);
}
/** 行を追加する。追加できなかった場合は、捨てた行数をタブへ知らせる */
function append(port, request) {
	try {
		const current = openStore(port);
		if (current.runner.append(request.table, request.columns, performance.now() + current.clockOffset.ms) === "backpressure") respond(port, {
			type: "dropped",
			table: request.table,
			rows: request.rowCount,
			reason: "too many pending writes"
		});
	} catch (error) {
		respond(port, {
			type: "dropped",
			table: request.table,
			rows: request.rowCount,
			reason: messageOf(error)
		});
	}
}
/**
* JSON のテキストを行として追加する
*
* 行にできなかったテキストは、1 件ごとに理由を付けてタブへ知らせる。
* 行にできたテキストを追加できなかった場合は、その行数をまとめて知らせる。
*/
function appendJson(port, request) {
	try {
		const current = openStore(port);
		const result = current.runner.appendJsonEncoded(request.table, request.data, request.lengths, performance.now() + current.clockOffset.ms);
		for (const rejected of result.rejected) respond(port, {
			type: "dropped",
			table: request.table,
			rows: 1,
			reason: rejected.reason
		});
		const accepted = request.lengths.length - result.rejected.length;
		if (result.status === "backpressure" && accepted > 0) respond(port, {
			type: "dropped",
			table: request.table,
			rows: accepted,
			reason: "too many pending writes"
		});
	} catch (error) {
		respond(port, {
			type: "dropped",
			table: request.table,
			rows: request.lengths.length,
			reason: messageOf(error)
		});
	}
}
/**
* タブを切り離す。ストアを開いているタブがなくなったら、エンジンを止める
*
* すでに切り離したタブに対しては、何もしない。
*/
async function detach(port) {
	const current = store;
	if (current?.clients.delete(port) !== true || current.clients.size > 0) return;
	store = void 0;
	current.closed = true;
	clearInterval(current.timer);
	await current.runner.close();
}
/** いなくなったタブを切り離す。エンジンを止めるときの失敗は、知らせる相手がいないため無視する */
async function detachSilently(port) {
	try {
		await detach(port);
	} catch {}
}
/** 応答を返す依頼を処理する */
function handle(port, request) {
	switch (request.type) {
		case "open": return open(port, request);
		case "createTable":
		case "createJsonTable": {
			const current = openStore(port);
			const extended = createTable(current, request);
			const registered = current.tables.get(request.name);
			return {
				kind: "registered",
				fieldIds: current.runner.fieldIdsOf(request.name),
				extended,
				extensionDefaults: registered?.type === "createTable" ? registered.extensionDefaults : void 0,
				startupExpiryCandidates: current.runner.startupExpiryCandidates()
			};
		}
		case "snapshot": {
			const current = openStore(port);
			const segments = current.runner.segments();
			for (const [index, segment] of segments.entries()) {
				const bytes = current.storage.encryptedSize(segment.path);
				if (bytes !== void 0) segments[index] = {
					...segment,
					bytes
				};
			}
			return {
				kind: "snapshot",
				segments
			};
		}
		case "advanceClock": return advanceClock(openStore(port), request);
	}
}
/** ストアを開き直して別の世代から読まないよう、取得の前後で所有者を確認する */
async function getFile(port, request) {
	const current = openStore(port);
	const file = await current.storage.getFile(request.path, request.decrypt);
	if (openStore(port) !== current) throw new Error("store was closed while opening a segment");
	return {
		kind: "file",
		file
	};
}
/**
* 削除するパスを検証し、対象にできるものと拒否したものに分ける
*
* ストアが書くファイルだけを削除するため、テーブルのセグメントの相対パスだけを受け付ける。
* ディレクトリや、Iceberg のメタデータのファイルは対象にしない。対象にできないパスは、
* ほかのパスの削除を妨げないよう、失敗として知らせたうえで除外する。重複したパスは 1 つにする。
*/
function segmentPathsOf(paths) {
	const accepted = [];
	const rejected = [];
	for (const path of new Set(paths)) if (parseSealedSegmentPath(path) === void 0) rejected.push(path);
	else accepted.push(path);
	return {
		accepted,
		rejected
	};
}
/**
* 参照されなくなったセグメントを、一覧から外して削除する
*
* 一覧から外すのは、読み取り中の一覧があるかどうかによらない。外さないままにすると、
* 次の復旧や公開で、参照されていないファイルとして一覧へ戻り、再び公開される。
*
* 削除は、読み取り中の一覧がない場合だけ行う。読み取り中の一覧が返した File を、削除で
* 読めなくしないためである。読み取り中の一覧がある場合は、削除したパスを返さず、次の
* 保守で再試行させる。
*
* ファイルが存在しない場合は、削除できたものとして扱う。1 つのファイルの削除に失敗しても、
* ほかのファイルの削除は続ける。失敗は、ストレージの I/O の失敗として開いているタブへ
* 知らせ、削除できたパスには含めない。
*/
async function reclaimFiles(port, request) {
	const current = openStore(port);
	const { accepted: paths, rejected } = segmentPathsOf(request.paths);
	for (const path of rejected) reportStorageError(current.clients, /* @__PURE__ */ new RangeError(`refusing to reclaim a path that is not a sealed segment: path=${JSON.stringify(path)}`), path);
	if (paths.length === 0) return {
		kind: "reclaimed",
		paths: []
	};
	await current.runner.removeSealed(paths);
	let deleted = [];
	await navigator.locks.request(current.snapshotLock, { ifAvailable: true }, async (lock) => {
		if (lock !== null) deleted = await deleteSealedFiles(current, paths);
	});
	return {
		kind: "reclaimed",
		paths: deleted
	};
}
/** スナップショットの排他ロックを保持している間に、ファイルを順に削除する */
async function deleteSealedFiles(current, paths) {
	const deleted = [];
	for (const path of paths) {
		if (current.closed) break;
		try {
			await current.storage.delete(path);
			deleted.push(path);
			await current.storage.pruneEmptySegmentPartition(path).catch(() => {});
		} catch (error) {
			reportStorageError(current.clients, error, path);
		}
	}
	return deleted;
}
/** 確定済みの一覧に属さないファイルを、読み取り中の一覧がなければ削除する */
async function deleteFiles(port, request) {
	const current = openStore(port);
	let deleted = [];
	await navigator.locks.request(current.snapshotLock, { ifAvailable: true }, async (lock) => {
		if (lock !== null) deleted = await deleteSealedFiles(current, request.paths);
	});
	return {
		kind: "reclaimed",
		paths: deleted
	};
}
/** メンテナンスで使う時計の値を返す */
function maintenanceClock(current) {
	return {
		wallMs: current.clock.wallMs,
		elapsedMs: Math.floor(performance.now()) + current.clockOffset.ms - current.clock.monotonicMs
	};
}
/** 操作できなかった理由をタブへ返す */
function respondError(port, id, error) {
	const message = messageOf(error);
	if (error instanceof RetentionConflictError) respond(port, {
		type: "error",
		id,
		message,
		code: "retentionConflict"
	});
	else if (error instanceof SchemaMismatchRequestError) respond(port, {
		type: "error",
		id,
		message,
		code: "schemaMismatch"
	});
	else if (error instanceof PartitionSpecMismatchRequestError) respond(port, {
		type: "error",
		id,
		message,
		code: "partitionSpecMismatch"
	});
	else if (error instanceof TableKindMismatchRequestError) respond(port, {
		type: "error",
		id,
		message,
		code: "tableKindMismatch"
	});
	else if (error instanceof StoreEncryptionError) respond(port, {
		type: "error",
		id,
		message,
		code: "encryption"
	});
	else respond(port, {
		type: "error",
		id,
		message
	});
}
/** 結果を待ち、操作の受け付けとは独立して応答する */
async function reply(port, id, handleRequest) {
	try {
		respond(port, {
			type: "result",
			id,
			value: await handleRequest()
		});
	} catch (error) {
		respondError(port, id, error);
	}
}
/** コミットを受信順で登録し、完了の応答だけを後から送る */
function commit(port, id) {
	const current = openStore(port);
	const pending = current.clients.get(port);
	if (pending === void 0) throw new Error("store is not open");
	const completed = reply(port, id, async () => {
		await current.runner.commit();
		return { kind: "done" };
	});
	pending.add(completed);
	const forget = async () => {
		try {
			await completed;
		} catch {} finally {
			pending.delete(completed);
		}
	};
	forget();
}
/** タブからのメッセージを処理する */
async function dispatch(port, request) {
	if (request.type === "append") {
		append(port, request);
		return;
	}
	if (request.type === "appendJson") {
		appendJson(port, request);
		return;
	}
	try {
		switch (request.type) {
			case "commit":
				commit(port, request.id);
				break;
			case "close": {
				const pending = openStore(port).clients.get(port);
				await detach(port);
				reply(port, request.id, async () => {
					if (pending !== void 0) await Promise.allSettled(pending);
					return { kind: "done" };
				});
				break;
			}
			case "compact": {
				const current = openStore(port);
				reply(port, request.id, async () => ({
					kind: "compacted",
					result: await serializeCompaction(current, () => current.runner.compact())
				}));
				break;
			}
			case "rewrite": {
				const current = openStore(port);
				reply(port, request.id, async () => ({
					kind: "compacted",
					result: await serializeCompaction(current, () => current.runner.rewrite(request.tables, request.lineage, request.minSegments))
				}));
				break;
			}
			case "rewriteSegments": {
				const current = openStore(port);
				reply(port, request.id, async () => ({
					kind: "compacted",
					result: await serializeCompaction(current, () => current.runner.rewriteSegments(request.table, request.paths, request.fields, request.defaults, request.lineage))
				}));
				break;
			}
			case "alterPartition":
				reply(port, request.id, () => ({
					kind: "alteredPartition",
					specId: alterPartition(openStore(port), request)
				}));
				break;
			case "partitionSpecs":
				reply(port, request.id, () => ({
					kind: "partitionSpecs",
					...partitionSpecs(openStore(port), request)
				}));
				break;
			case "finalize":
				reply(port, request.id, async () => ({
					kind: "finalized",
					removed: await openStore(port).runner.finalize(request.paths)
				}));
				break;
			case "removeSealed":
				reply(port, request.id, async () => ({
					kind: "removedSealed",
					removed: await openStore(port).runner.removeSealed(request.paths)
				}));
				break;
			case "maintenanceClock":
				reply(port, request.id, () => ({
					kind: "maintenanceClock",
					clock: maintenanceClock(openStore(port))
				}));
				break;
			case "reclaimFiles":
				reply(port, request.id, () => reclaimFiles(port, request));
				break;
			case "deleteFiles":
				reply(port, request.id, () => deleteFiles(port, request));
				break;
			case "getFile":
				reply(port, request.id, () => getFile(port, request));
				break;
			case "inspectTable":
				reply(port, request.id, () => {
					const current = openStore(port);
					const table = current.tables.get(request.name);
					return {
						kind: "inspectedTable",
						tableType: table?.type,
						extensionDefaults: table?.type === "createTable" ? table.extensionDefaults : void 0,
						fieldIds: table === void 0 ? void 0 : current.runner.fieldIdsOf(request.name)
					};
				});
				break;
			case "open":
			case "createTable":
			case "createJsonTable":
			case "snapshot":
			case "advanceClock": await reply(port, request.id, () => handle(port, request));
		}
	} catch (error) {
		respondError(port, request.id, error);
	}
}
/**
* 最後に受け取ったメッセージの処理
*
* メッセージは、どのタブから届いたものも、届いた順に 1 つずつ処理する。ストアを開き終える
* 前に届いたテーブルの作成や行の追加を、開き終えた後に実行するためである。
*/
let queue = Promise.resolve();
/** 前の処理が終わってから、次の処理を実行する */
function enqueue(task) {
	const run = async (previous) => {
		try {
			await previous;
		} catch {}
		await task();
	};
	queue = run(queue);
}
globalThis.addEventListener("connect", (event) => {
	if (!(event instanceof MessageEvent)) return;
	const [port] = event.ports;
	if (port === void 0) return;
	port.addEventListener("message", (message) => {
		enqueue(() => dispatch(port, message.data));
	});
	port.start();
});
