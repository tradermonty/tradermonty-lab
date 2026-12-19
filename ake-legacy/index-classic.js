// Patched copy of @shiguredo/ake 2026.1.0-canary.6 index.js (Apache-2.0): starts worker-classic.js, an esbuild IIFE bundle of worker.js.
import { A as fromCatalogStatistics, B as ensureRewritableDefaults, D as buildDeletionVectors, F as jsonColumnsOf, H as transferablesOf, I as jsonShreddedKeysOf, L as RowBuffer, M as toIcebergCatalogRecord, N as ake_wasm_bg_default, O as verifyDeletionVector, P as JsonTable, R as columnsFromBatch, S as readParquetVariants, T as callInitializedWasm, U as validateName, V as fieldsOf, b as readParquetColumns, c as writeIcebergFile, d as fieldsForJson, f as matchesIcebergSchema, j as lastUpdatedMsOf, k as IcebergCatalog, n as buildIcebergFromFields, o as readIcebergFile, s as readRecordCountOf, t as buildDeleteSnapshot, u as UnsupportedFormatError, w as ensurePackagedWasm, z as defaultsOf } from "./export-CTsbKAER.js";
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
/** テーブル種別とスキーマの照合に使う文字列表現。カラムの順序も定義の一部である */
function tableDefinitionOf(request) {
	return request.type === "createTable" ? JSON.stringify({
		type: request.type,
		fields: request.fields
	}) : JSON.stringify({
		type: request.type,
		columns: request.columns,
		payload: request.payload,
		shredded: request.shredded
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
/** 同名のテーブルが異なる定義で登録されている */
function tableDefinitionConflict(name) {
	return /* @__PURE__ */ new Error(`table is already open with a different definition: name=${name}`);
}
// src/segment_path.ts
/** ディレクトリ名は先頭に 0 を付けず、ファイル名の連番は最低 6 桁にそろえる */
const SEALED_SEGMENT_PATTERN = /^tables\/(?<table>[A-Za-z0-9_-]{1,64})\/partition_ms=(?<width>[1-9][0-9]{0,19})\/partition_start_ms=(?<start>0|[1-9][0-9]{0,19})\/(?<first>[0-9]{6,20})(?:-(?<last>[0-9]{6,20}))?\.parquet$/u;
/** ディレクトリ名とファイル名に入る数値の上限 */
const MAX_U64 = 18446744073709551615n;
/** 確定済みセグメントとして正しい相対パスであれば、そのパーティションを返す */
function parseSealedSegmentPath(path) {
	const match = SEALED_SEGMENT_PATTERN.exec(path);
	const groups = match?.groups;
	if (match?.[0] !== path || groups === void 0) return;
	const { table, width, start, first, last } = groups;
	if (table === void 0 || width === void 0 || start === void 0 || first === void 0) return;
	const partitionMs = BigInt(width);
	const partitionStartMs = BigInt(start);
	const firstSequence = BigInt(first);
	const lastSequence = last === void 0 ? firstSequence : BigInt(last);
	if (partitionMs > MAX_U64 || partitionStartMs > MAX_U64 || partitionStartMs % partitionMs !== 0n || lastSequence > MAX_U64 || firstSequence.toString().padStart(6, "0") !== first || last !== void 0 && (lastSequence <= firstSequence || lastSequence.toString().padStart(6, "0") !== last)) return;
	return {
		table,
		partitionMs,
		partitionStartMs
	};
}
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
/** 保持期間を検証し、指定順序に依存しない設定を返す */
function normalizeRetention(retention, partitionMs) {
	if (!Number.isSafeInteger(partitionMs) || partitionMs <= 0) throw new RangeError(`invalid partitionMs: expected a positive safe integer, actual=${partitionMs}`);
	if (retention === void 0 || retention === false) return;
	if (retention === null || typeof retention !== "object" || Array.isArray(retention)) throw new TypeError("invalid retention: expected an object with maxAgeMs or tableMaxAgeMs");
	for (const key of Object.keys(retention)) if (key !== "maxAgeMs" && key !== "tableMaxAgeMs") throw new TypeError(`unknown retention option: name=${key}`);
	function validateAge(age, location) {
		if (!Number.isSafeInteger(age) || age < partitionMs) throw new RangeError(`invalid ${location}: expected a safe integer of at least ${partitionMs}, actual=${age}`);
	}
	const { maxAgeMs, tableMaxAgeMs } = retention;
	if (maxAgeMs !== void 0) validateAge(maxAgeMs, "retention maxAgeMs");
	if (tableMaxAgeMs !== void 0 && (tableMaxAgeMs === null || typeof tableMaxAgeMs !== "object" || Array.isArray(tableMaxAgeMs))) throw new TypeError("invalid tableMaxAgeMs: expected a record of table names and ages");
	const entries = Object.entries(tableMaxAgeMs ?? {});
	for (const [name, age] of entries) {
		validateName("table", name);
		validateAge(age, `table retention maxAgeMs for ${name}`);
		if (maxAgeMs !== void 0 && age > maxAgeMs) throw new RangeError(`invalid table retention maxAgeMs: table=${name}, expected at most ${maxAgeMs}, actual=${age}`);
	}
	if (entries.length === 0) return maxAgeMs === void 0 ? void 0 : { maxAgeMs };
	const tables = Object.fromEntries(entries.toSorted(([left], [right]) => left < right ? -1 : 1));
	return maxAgeMs === void 0 ? { tableMaxAgeMs: tables } : {
		maxAgeMs,
		tableMaxAgeMs: tables
	};
}
// src/storage/opfs.ts
/** パスの区切り文字 */
const SEPARATOR = "/";
/** ディレクトリの取り違えを防ぐ、Iceberg カタログ名の記録 */
const ICEBERG_CATALOG_FILE = "iceberg-catalog";
/** エラーが、対象の不在を表すかどうかを返す */
function isNotFound(error) {
	return error instanceof DOMException && error.name === "NotFoundError";
}
/** カタログ名の記録があれば照合する。空の記録は途中で中断した初回作成として扱う */
async function icebergCatalogBinding(directory, catalogName) {
	try {
		const binding = await (await directory.getFileHandle(ICEBERG_CATALOG_FILE)).getFile();
		if (binding.size === 0) return false;
		const actual = JSON.parse(await binding.text());
		if (actual !== catalogName) throw new Error(`store belongs to a different iceberg catalog: expected=${JSON.stringify(catalogName)}, actual=${JSON.stringify(actual)}`);
		return true;
	} catch (error) {
		if (isNotFound(error)) return false;
		throw error;
	}
}
/** ファイルのハンドルが名前を変える機能を持つかどうかを判定する */
function isMovable(handle) {
	return "move" in handle && typeof handle.move === "function";
}
/**
* メモリに保持する write の上限 (バイト)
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
	/** OPFS の直下にある指定した名前のディレクトリを、ストアのルートとして開く */
	static async open(directory) {
		validateDirectory(directory);
		const releaseLock = await acquireLock(directory);
		if (releaseLock === "unavailable") throw new Error(`store is already open in another worker: directory=${directory}`);
		try {
			const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory, { create: true });
			return new OpfsStorage(root, releaseLock);
		} catch (error) {
			await releaseLock();
			throw error;
		}
	}
	/** Iceberg のカタログ名を、ディレクトリの排他を保持している間に記録する */
	bindIcebergCatalog(catalogName) {
		return this.#enqueue(async () => {
			if (!await icebergCatalogBinding(this.#root, catalogName)) {
				const stream = await (await this.#root.getFileHandle(ICEBERG_CATALOG_FILE, { create: true })).createWritable();
				try {
					await stream.write(JSON.stringify(catalogName));
					await stream.close();
				} catch (error) {
					await stream.abort().catch(() => {});
					throw error;
				}
			}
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
	list() {
		return this.#enqueue(async () => {
			const entries = [];
			await OpfsStorage.#walk(this.#root, "", entries);
			return entries;
		});
	}
	create(path) {
		return this.#enqueue(async () => {
			const { directories, name } = splitPath(path);
			const directory = await this.#directory(directories, true);
			const handle = await directory.getFileHandle(name, { create: true });
			const existing = this.#openFiles.get(path);
			if (existing?.stream !== void 0) await existing.stream.abort();
			this.#openFiles.delete(path);
			const stream = await handle.createWritable({ keepExistingData: false });
			this.#openFiles.set(path, {
				directory,
				handle,
				stream,
				pending: [],
				pendingBytes: 0
			});
		});
	}
	write(path, offset, bytes) {
		return this.#enqueue(async () => {
			const file = this.#openFiles.get(path);
			if (file?.stream === void 0) throw new Error(`file is not open for writing: path=${path}`);
			const { buffer } = bytes;
			if (!(buffer instanceof ArrayBuffer)) throw new TypeError(`bytes must not be backed by a shared buffer: path=${path}`);
			file.pending.push({
				offset,
				bytes: new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength)
			});
			file.pendingBytes += bytes.byteLength;
			if (file.pendingBytes >= MAX_PENDING_WRITE_BYTES) await this.#flush(file);
		});
	}
	sync(path) {
		return this.#enqueue(async () => {
			const file = this.#openFiles.get(path);
			if (file?.stream === void 0) throw new Error(`file is not open for writing: path=${path}`);
			await this.#flush(file);
			const { stream } = file;
			await stream.close();
			file.stream = void 0;
		});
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
		});
	}
	/**
	* パスが指すファイルを File として返す
	*
	* File はファイル全体をメモリへ読み込まずに扱えるため、DuckDB-Wasm などへそのまま
	* 登録できる。確定済みのセグメントに対してだけ呼ばれる。返す File は呼び出した時点の
	* ファイルの状態を表す。その後にファイルが削除されると、読めなくなることがある。
	*
	* 根拠: File System Standard (Living Standard) の 2.3.1 節 "The getFile() method"。
	* Living Standard であり、将来変更される可能性がある。
	*/
	getFile(path) {
		return this.#enqueue(() => this.#fileOf(path));
	}
	read(path) {
		return this.#enqueue(async () => {
			const file = await this.#fileOf(path);
			return new Uint8Array(await file.arrayBuffer());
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
				if (isNotFound(error)) return;
				throw error;
			}
		});
	}
	/** 確定済みのファイルを消した後、空になったパーティションだけを掃除する */
	pruneEmptySegmentPartition(path) {
		return this.#enqueue(async () => {
			const { directories } = splitPath(path);
			const name = directories.pop();
			if (directories.length !== 3 || name === void 0 || !name.startsWith("partition_start_ms=")) return;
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
				if (isNotFound(error)) return;
				throw error;
			}
			await removeDirectory(directory, name);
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
		name: `ake:7c:${directory}`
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
* `Store.table()` で取得する。追加した行はコミットするまで永続化されない。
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
	/** @internal `Store.table()` から呼び出す */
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
/** 既定値を、ワーカーへ送る文字列にする */
function wireDefaultsOf(fields, defaults) {
	const values = {};
	for (const field of fields) {
		const value = defaults[field.name];
		if (value !== void 0) {
			if (field.type === "binary") throw new RangeError(`binary default is not supported: column=${field.name}`);
			values[field.name] = String(value);
		}
	}
	return values;
}
/** 非公開の実装を、このモジュール内の試験用入口から呼ぶ */
let openStoreWithOptions;
/** 配布エントリには含めない。リポジトリ内の結合試験でだけ設定を変更する */
function openConfiguredStore(options, internal = {}) {
	return openStoreWithOptions(options, internal);
}
const KIBIBYTE = 1024;
const MEBIBYTE = KIBIBYTE * KIBIBYTE;
const SECOND_MS = 1e3;
/** テーブルが 1 つだけのときに、行をまとめて送る行数 */
const SINGLE_TABLE_BATCH_ROWS = 4096;
/** タブが開いている間だけ保持する、ロックの名前の接頭辞 */
const CLIENT_LOCK_PREFIX = "ake-client:";
/** 旧版の設定の移行先を返す */
function migrationOf(key) {
	if (key === "retentionMaxAgeMs") return "use the retention option: retention.maxAgeMs";
	if (key === "session") return "the session option was removed";
	return "use @shiguredo/ake/api";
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
		const { directory, partitionMs: requestedPartitionMs, retention: requestedRetention } = options;
		validateName("directory", directory);
		for (const key of [
			"initialClock",
			"initialWallMs",
			"maxWallJumpMs",
			"retentionMaxAgeMs",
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
		const partitionMs = requestedPartitionMs ?? 36e5;
		const retention = normalizeRetention(requestedRetention, partitionMs);
		if (internal.persist ?? true) await requestPersistence();
		const clientLock = `${CLIENT_LOCK_PREFIX}${crypto.randomUUID()}`;
		const releaseClientLock = await holdClientLock(clientLock);
		let store;
		try {
			const worker = connectStoreWorker(directory);
			store = new Store(worker, releaseClientLock, internal, snapshotLockName(directory));
			const opened = await store.#request({
				type: "open",
				protocolVersion: 7,
				directory,
				keepSupersededSegments: internal.keepSupersededSegments ?? false,
				icebergSettings: internal.icebergSettings,
				icebergCatalogName: internal.icebergCatalogName,
				wasmUrl: new URL(ake_wasm_bg_default, import.meta.url).href,
				tickIntervalMs: internal.tickIntervalMs ?? SECOND_MS,
				clientLock,
				retention: requestedRetention === void 0 ? void 0 : retention ?? false,
				options: {
					rowGroupTargetBytes: internal.rowGroupTargetBytes ?? 256 * KIBIBYTE,
					rowGroupIntervalMs: internal.rowGroupIntervalMs ?? 5 * SECOND_MS,
					segmentMaxBytes: internal.segmentMaxBytes ?? 32 * MEBIBYTE,
					segmentIntervalMs: internal.segmentIntervalMs ?? 5 * SECOND_MS,
					maxPendingIoBytes: internal.maxPendingIoBytes ?? 16 * MEBIBYTE,
					compactionMinSegments: internal.compactionMinSegments ?? 12,
					compression: internal.compression ?? "zstd",
					statistics: internal.statistics ?? true,
					partitionMs
				}
			});
			if (opened?.kind !== "opened" || opened.protocolVersion !== 7) throw new Error("incompatible store worker: reload the application with matching assets");
			store.#startupExpiryCandidates = Object.freeze(opened.startupExpiryCandidates);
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
	/** このエンジンの起動時に期限切れに見えたデータの概要。起動後のドロップでは更新しない */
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
		this.#ensureOpen();
		validateName("table name", name);
		const fields = fieldsOf(schema);
		const defaults = defaultsOf(fields, options.defaults);
		ensureRewritableDefaults(fields, defaults);
		const request = {
			type: "createTable",
			name,
			fields
		};
		const definition = tableDefinitionOf(request);
		const existing = this.#tables.get(name);
		if (existing !== void 0) {
			if (existing.type !== "table") throw tableDefinitionConflict(name);
			if (existing.definition === definition) return existing.table;
			if (!fieldsExtend(existing.fields, fields)) throw tableDefinitionConflict(name);
			for (const field of fields.slice(existing.fields.length)) if (!field.nullable && defaults[field.name] === void 0) throw new RangeError(`default value is required for a non-nullable added column: column=${field.name}`);
			await this.#registerTable(request);
			const table = new Table(name, fields, defaults, () => this.#batchRows.rows, (...arguments_) => {
				this.#append(...arguments_);
			}, () => {
				this.#ensureOpen();
			});
			this.#tables.set(name, {
				type: "table",
				definition,
				fields,
				table
			});
			this.#updateBatchRows();
			return table;
		}
		await this.#registerTable(request);
		const registered = this.#tables.get(name);
		if (registered?.type === "table" && registered.definition === definition) return registered.table;
		const table = new Table(name, fields, defaults, () => this.#batchRows.rows, (...arguments_) => {
			this.#append(...arguments_);
		}, () => {
			this.#ensureOpen();
		});
		this.#tables.set(name, {
			type: "table",
			definition,
			fields,
			table
		});
		this.#updateBatchRows();
		return table;
	}
	/**
	* JSON のテキストを行として取り込むテーブルを取得する
	*
	* JSON のテキスト 1 件が 1 行になる。テキストの全体が VARIANT のカラムに入り、
	* `schema.columns` で指定したキーの値が、型付きのカラムにも入る。
	*
	* テーブルの登録が成功してから解決する。同じエンジンですでに登録されている場合は、
	* カラムの順序とテーブルの種別を含めて定義が一致するときだけ取得できる。
	*/
	async jsonTable(name, schema) {
		this.#ensureOpen();
		validateName("table name", name);
		const columns = jsonColumnsOf(schema);
		const shredded = jsonShreddedKeysOf(schema, columns);
		const request = {
			type: "createJsonTable",
			name,
			columns,
			payload: schema.payload,
			shredded
		};
		const definition = tableDefinitionOf(request);
		const existing = this.#registeredTable(name, definition);
		if (existing !== void 0) {
			if (existing.type !== "jsonTable") throw tableDefinitionConflict(name);
			return existing.table;
		}
		await this.#registerTable(request);
		const registered = this.#registeredTable(name, definition);
		if (registered?.type === "jsonTable") return registered.table;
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
	/** すでに取得したテーブルでも、異なる定義で使わせない */
	#registeredTable(name, definition) {
		const existing = this.#tables.get(name);
		if (existing !== void 0 && existing.definition !== definition) throw tableDefinitionConflict(name);
		return existing;
	}
	/** ワーカーの登録が成功し、ストアもまだ有効なことを確認する */
	async #registerTable(request) {
		const result = await this.#request(request);
		if (result.kind !== "done") throw new Error(`unexpected response: expected done, actual=${result.kind}`);
		this.#ensureOpen();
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
	*/
	async rewrite(tables, lineage) {
		this.#ensureOpen();
		const value = await this.#request({
			type: "rewrite",
			...tables === void 0 ? {} : { tables },
			...lineage === void 0 ? {} : { lineage }
		});
		if (value.kind !== "compacted") throw new Error(`unexpected response: expected compacted, actual=${value.kind}`);
		return value.result;
	}
	/**
	* 指定したセグメントを、指定したスキーマで書き直す
	*
	* スキーマは末尾へのカラム追加でなければならない。元のセグメントは、カタログを
	* 新しいスナップショットへ切り替えた後に finalize で削除する。
	*/
	async rewriteSegments(table, paths, fields, defaults, lineage) {
		this.#ensureOpen();
		const value = await this.#request({
			type: "rewriteSegments",
			table,
			paths,
			fields,
			defaults: wireDefaultsOf(fields, defaults),
			lineage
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
	snapshot() {
		return this.#snapshot(true);
	}
	/**
	* 読み取りリースを取らずに、現在の確定済みセグメントの一覧を取得する
	*
	* @internal カタログの切り替え中に、既に保持している読み取りリースの範囲で使う
	*/
	snapshotWithoutLease() {
		return this.#snapshot(false);
	}
	/** 確定済みのセグメントの一覧を取得する。lease が true の場合は読み取りロックを取る */
	async #snapshot(lease) {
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
					const info = {
						id: `${segment.table}/${segment.partitionStartMs}/${segment.sequence}-${segment.lastSequence}`,
						path: segment.path,
						table: segment.table,
						partitionMs: segment.partitionMs,
						partitionStartMs: segment.partitionStartMs,
						sequence: segment.sequence,
						lastSequence: segment.lastSequence,
						bytes: segment.bytes,
						rows: segment.rows
					};
					paths.set(info, segment.path);
					return info;
				}),
				getFile: async (segment) => {
					ensureOpen();
					const path = paths.get(segment);
					if (path === void 0) throw new Error(`unknown segment: id=${JSON.stringify(segment.id)}`);
					const reply = await this.#request({
						type: "getFile",
						path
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
		else pending.reject(response.code === "retentionConflict" ? retentionConflictError(response.message) : new Error(response.message));
	}
	/** 応答を待っている依頼をすべて失敗させる */
	#failAll(error) {
		for (const pending of this.#pending.values()) pending.reject(error);
		this.#pending.clear();
	}
};
// src/iceberg/catalog_schema.ts
/**
* JSON テーブルの shredding 構成を、metadata.json の properties に書く形にする
*
* この構成を変えると、既存ファイルと新しいファイルで `typed_value` の持ち方が変わる。
* 再起動後に黙って変えられないよう、metadata に残して照合する。
*/
function shreddingPropertiesOf(registered) {
	if (registered.kind !== "json") return {};
	const keys = [...jsonShreddedKeysOf(registered.schema, jsonColumnsOf(registered.schema))];
	return keys.length === 0 ? {} : { "ake.shredded-columns": keys.join(",") };
}
/**
* カタログに保存しているスキーマのカラム定義を返す
*
* 登録済みのスキーマは、まだコミットしていないカラム追加を反映している。そのスキーマで
* ファイルを読むと、書き直していないファイルに無いカラムを要求して失敗する。カタログから
* 読めない場合は、登録済みのスキーマを使う。
*/
function catalogFieldsOf(record, schema) {
	return userFieldsOfMetadata(record.metadataBytes) ?? fieldsOf(schema);
}
/** 置き換えたセグメントの概要を返す */
function deletedFilesOf(segments) {
	return {
		fileCount: segments.length,
		rowCount: segments.reduce((total, segment) => total + (segment.rows ?? 0n), 0n),
		fileSize: segments.reduce((total, segment) => total + segment.bytes, 0n)
	};
}
/** metadata.json の properties から、Shredding したカラムの並びを返す */
function shreddedColumnsOf(metadataBytes) {
	let parsed;
	try {
		parsed = JSON.parse(new TextDecoder().decode(metadataBytes));
	} catch {
		return;
	}
	if (typeof parsed !== "object" || parsed === null) return;
	const properties = Reflect.get(parsed, "properties");
	if (typeof properties !== "object" || properties === null) return;
	const value = Reflect.get(properties, "ake.shredded-columns");
	if (typeof value !== "string" || value === "") return;
	return value.split(",");
}
/** Iceberg の型を、Ake のスカラーカラムの型へ戻す */
const ICEBERG_VALUE_TYPES = {
	boolean: "boolean",
	int: "int32",
	long: "int64",
	float: "float32",
	double: "float64",
	binary: "binary",
	string: "string"
};
/** パーティション用のカラムの名前 */
const PARTITION_COLUMN_NAME = "_ake_partition_start_ms";
/** metadata.json のスキーマから、ユーザーのカラム定義を読む */
function userFieldsOfMetadata(metadataBytes) {
	let parsed;
	try {
		parsed = JSON.parse(new TextDecoder().decode(metadataBytes));
	} catch {
		return;
	}
	if (typeof parsed !== "object" || parsed === null) return;
	const schemasValue = Reflect.get(parsed, "schemas");
	const currentIdValue = Reflect.get(parsed, "current-schema-id");
	if (!Array.isArray(schemasValue)) return;
	const currentId = typeof currentIdValue === "number" ? currentIdValue : 0;
	const current = schemasValue.find((candidate) => typeof candidate === "object" && candidate !== null && Reflect.get(candidate, "schema-id") === currentId);
	if (typeof current !== "object" || current === null) return;
	const rawFields = Reflect.get(current, "fields");
	if (!Array.isArray(rawFields)) return;
	const fields = [];
	for (const raw of rawFields) {
		if (typeof raw !== "object" || raw === null) return;
		const name = Reflect.get(raw, "name");
		const required = Reflect.get(raw, "required");
		const typeName = Reflect.get(raw, "type");
		if (typeof name !== "string" || typeof required !== "boolean" || typeof typeName !== "string") return;
		if (name !== PARTITION_COLUMN_NAME) {
			const type = ICEBERG_VALUE_TYPES[typeName];
			if (type === void 0) return;
			fields.push({
				name,
				type,
				nullable: !required
			});
		}
	}
	return fields;
}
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
	for (const field of fields) row[field.name] = columnValueAt(columns.get(field.name), position);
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
		if (parsed.partitionStartMs > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`deletion vector partition is too large: path=${relativePath}`);
		if (input.affected.get(relativePath) === void 0) throw new Error(`deletion vector positions are missing: path=${relativePath}`);
		deleteFiles.push({
			puffinPath: `opfs://${input.directory}/${puffinRelativePath}`,
			puffinRelativePath,
			puffinSizeInBytes: String(puffin.bytes.byteLength),
			referencedDataFile: relativePath,
			contentOffset: String(blob.offset),
			contentSizeInBytes: String(blob.length),
			cardinality: String(blob.cardinality),
			partitionStartMs: Number(parsed.partitionStartMs),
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
	return left.table === right.table && left.partitionMs === right.partitionMs && left.partitionStartMs === right.partitionStartMs;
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
	return left.partitionMs === right.partitionMs && left.partitionStartMs === right.partitionStartMs;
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
async function mapDeletedPositions(directory, previous, outputs, replaced) {
	const deleted = await readDeletionPositions(directory, previous.deleteFiles ?? []);
	const affected = /* @__PURE__ */ new Map();
	for (const output of outputs) {
		const inputs = inputsOf(output, replaced);
		if (inputs.length === 0) throw new Error(`compaction input is missing: output=${output.path}`);
		const inputCounts = [];
		for (const input of inputs) inputCounts.push(await recordCountOf(directory, input));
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
/** セグメントの行数を返す。エンジンが行数を持たない場合は Footer から読む */
function recordCountOf(directory, segment) {
	if (segment.rows !== void 0) return segment.rows;
	return readRecordCountOf(directory, segment);
}
/** コンパクションで置き換えた入力の削除ベクターを、出力向けに作り直す */
async function buildCompactionDeletionVectors(input) {
	if (input.previous === void 0 || (input.previous.deleteFiles?.length ?? 0) === 0) return [];
	const affected = await mapDeletedPositions(input.directory, input.previous, input.outputs, input.replaced);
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
/** 指定した時刻以前のスナップショットが、カタログに残っていない */
var SnapshotAtNotFoundError = class extends Error {
	/** 指定した時刻 (エポックミリ秒) */
	timestampMs;
	constructor(timestampMs) {
		super(`snapshot at the given time is not found: timestampMs=${timestampMs}`);
		this.name = "SnapshotAtNotFoundError";
		this.timestampMs = timestampMs;
	}
};
/** カタログに保存しているスキーマと、登録しようとしているスキーマが違う */
var SchemaMismatchError = class extends Error {
	constructor(table) {
		super(`schema does not match the catalog: table=${table}`);
		this.name = "SchemaMismatchError";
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
async function gcOrphanFiles(directory, catalog, catalogName) {
	let storage;
	try {
		storage = await OpfsStorage.open(directory);
	} catch (error) {
		if (isStoreAlreadyOpen(error)) return;
		throw error;
	}
	try {
		await storage.bindIcebergCatalog(catalogName);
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
/** カタログと OPFS の対応を照合してから、データをすべて破棄する */
async function destroyIcebergStorage(directory, catalogName) {
	await navigator.locks.request(catalogLockName(catalogName), { ifAvailable: true }, async (lock) => {
		if (lock === null) throw new Error(`iceberg catalog is in use: name=${catalogName}`);
		const catalog = await IcebergCatalog.open(catalogName);
		try {
			await catalog.bindDirectory(directory);
			await OpfsStorage.destroy(directory, catalogName);
		} finally {
			catalog.close();
		}
		await IcebergCatalog.delete(catalogName);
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
/** カタログやストレージを開く前にオプションを検証する */
function normalizeIcebergRetention(retention, partitionMs) {
	return normalizeRetention(retention, partitionMs ?? 36e5);
}
/** 対象テーブルの保持期間を返す。オブジェクトの継承プロパティは設定として扱わない */
function retentionAgeOf(retention, table) {
	const perTable = retention.tableMaxAgeMs;
	return perTable !== void 0 && Object.hasOwn(perTable, table) ? perTable[table] : retention.maxAgeMs;
}
/** 保持期間の猶予が過ぎたテーブルについて、期限切れとなるパーティションの終了時刻の上限を返す */
function expiryCutoffOf(retention, table, clock) {
	const age = retentionAgeOf(retention, table);
	return age === void 0 || clock.elapsedMs < age ? void 0 : BigInt(clock.wallMs) + BigInt(clock.elapsedMs) - BigInt(age);
}
/** Ake の相対パスから、受け付け時刻で区切ったパーティションの終了時刻を得る */
function partitionEndOf(path) {
	const partition = parseSealedSegmentPath(path);
	return partition === void 0 ? void 0 : partition.partitionStartMs + partition.partitionMs;
}
// src/iceberg/store.ts
/** ディレクトリから既定のカタログ名を作る */
function defaultCatalogName(directory) {
	return `ake-${directory}`;
}
/** 自動コミットと、自動コミットを無効にした場合の保守周期 (ミリ秒) */
const DEFAULT_MAINTENANCE_INTERVAL_MS = 5e3;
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
	#store;
	#catalog;
	#directory;
	#catalogName;
	#catalogLock;
	#autoCommitIntervalMs;
	#autoCompactMinSegments;
	/** 保持する Iceberg のスナップショット数 */
	#snapshotRetentionCount;
	#retention;
	/** 期限切れに見えるが、エンジンの起動時はまだ削除しないデータ */
	startupExpiryCandidates;
	/** 正規化済みの保持期間。指定していない場合は undefined */
	get retention() {
		return this.#retention;
	}
	/** このストアで登録したテーブル */
	#tables = /* @__PURE__ */ new Map();
	/** スキーマを広げたが、まだカタログを新しいスキーマにしていないテーブル */
	#pendingSchemaChanges = /* @__PURE__ */ new Set();
	/** 閉じていない snapshot が保持しているカタログの読み取りロックの解放関数 */
	#snapshotReleases = /* @__PURE__ */ new Set();
	/** 自動コミットのタイマー */
	#autoCommitTimer;
	/** 実行中の自動保守。閉じるときはこれが終わるまで待つ */
	#autoCommitTask;
	/** 閉じる処理を始めたかどうか */
	#closed = false;
	/** このタブ内で、カタログのロック取得を直列化する待ち行列 */
	#catalogQueue = Promise.resolve();
	/**
	* 自動コミットに失敗したときに呼ばれる関数
	*
	* 自動コミットは失敗しても次の周期で再試行するため、失敗はこの関数で知らせる。
	* 省略した場合は何もしない。
	*/
	onCommitError;
	/** 直近の自動コミットの失敗。次に成功すると undefined に戻る */
	#lastCommitError;
	/** 直近の自動コミットの失敗。まだ失敗していない場合は undefined */
	get lastCommitError() {
		return this.#lastCommitError;
	}
	constructor(store, catalog, directory, catalogName, autoCommitIntervalMs, autoCompactMinSegments, snapshotRetentionCount, retention, startupExpiryCandidates) {
		this.#store = store;
		this.#catalog = catalog;
		this.#directory = directory;
		this.#catalogName = catalogName;
		this.#catalogLock = catalogLockName(catalogName);
		this.#autoCommitIntervalMs = autoCommitIntervalMs;
		this.#autoCompactMinSegments = autoCompactMinSegments;
		this.#snapshotRetentionCount = snapshotRetentionCount;
		this.#retention = retention;
		this.startupExpiryCandidates = Object.freeze(startupExpiryCandidates);
	}
	/**
	* ストアとカタログを開く
	*
	* エンジンを起動する前に、カタログが参照していない Parquet を回収する。前回の
	* 公開に失敗したデータが対象である。開いた後は、一定間隔で自動的にカタログを更新する。
	*/
	static async open(options) {
		const retention = normalizeIcebergRetention(options.retention, options.partitionMs);
		const snapshotRetentionCount = options.snapshotRetentionCount ?? 2;
		if (!Number.isSafeInteger(snapshotRetentionCount) || snapshotRetentionCount < 1) throw new RangeError("snapshotRetentionCount must be a positive safe integer");
		const catalogName = options.catalogName ?? defaultCatalogName(options.directory);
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
			await gcOrphanFiles(options.directory, catalog, catalogName);
			store = await openConfiguredStore({
				...options,
				retention: false
			}, {
				compactionMinSegments: 0,
				keepSupersededSegments: true,
				icebergCatalogName: catalogName,
				icebergSettings: JSON.stringify([
					catalogName,
					snapshotRetentionCount,
					retention
				])
			});
			const icebergStore = new IcebergStore(store, catalog, options.directory, catalogName, options.autoCommitIntervalMs ?? DEFAULT_MAINTENANCE_INTERVAL_MS, options.autoCompactMinSegments ?? 12, snapshotRetentionCount, retention, await startupExpiryCandidatesOf(catalog, store, retention));
			await icebergStore.#reclaimFiles();
			icebergStore.#startAutoCommit();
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
	/** テーブルを登録する。スキーマは commit 時のメタデータの組み立てに使う */
	async table(name, schema, options = {}) {
		const fields = fieldsOf(schema);
		const defaults = defaultsOf(fields, options.defaults);
		const change = await this.#schemaChangeOf(name, fields, defaults);
		if (change === "mismatch") throw new SchemaMismatchError(name);
		const table = await this.#store.table(name, schema, { defaults });
		this.#tables.set(name, {
			kind: "scalar",
			schema,
			defaults
		});
		if (change === "extend") this.#pendingSchemaChanges.add(name);
		return table;
	}
	/** JSON テーブルを登録する。VARIANT は Iceberg v3 の variant として書き出す */
	async jsonTable(name, schema) {
		await this.#ensureSchemaMatches(name, fieldsForJson(schema));
		await this.#ensureShreddingMatches(name, schema);
		const table = await this.#store.jsonTable(name, schema);
		this.#tables.set(name, {
			kind: "json",
			schema
		});
		return table;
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
	async snapshotVersions(table) {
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
	/** ストアとカタログを破棄する */
	static destroy(directory, catalogName) {
		return destroyIcebergStorage(directory, catalogName ?? defaultCatalogName(directory));
	}
	/** 一定間隔でデータを公開し、期限切れや削除に失敗したファイルを回収する */
	#startAutoCommit() {
		this.#autoCommitTimer = setInterval(() => {
			if (!this.#closed && this.#autoCommitTask === void 0 && !hasOpenCatalogReadLock(this.#catalogLock)) this.#autoCommitTask = this.#runAutoCommit();
		}, this.#autoCommitIntervalMs > 0 ? this.#autoCommitIntervalMs : DEFAULT_MAINTENANCE_INTERVAL_MS);
	}
	/** 自動コミットと保守を 1 回実行する。失敗しても次の周期で再試行する */
	async #runAutoCommit() {
		try {
			await (this.#autoCommitIntervalMs > 0 ? this.commit() : this.#runRetention());
			if (!this.#closed) await this.#maybeCompact();
			this.#lastCommitError = void 0;
		} catch (error) {
			if (error instanceof SnapshotOpenError) {
				this.#lastCommitError = void 0;
				return;
			}
			this.#reportCommitError(error);
		} finally {
			this.#autoCommitTask = void 0;
		}
	}
	/** 自動コミットの失敗を利用者へ知らせる */
	#reportCommitError(error) {
		const failure = error instanceof Error ? error : new Error(String(error));
		this.#lastCommitError = failure;
		const handler = this.onCommitError;
		if (handler === void 0) return;
		try {
			handler(failure);
		} catch {}
	}
	/** 現在の版にセグメントが十分あるテーブルがあれば、コンパクションを行う */
	async #maybeCompact() {
		if (this.#autoCompactMinSegments <= 0) return;
		const snapshot = await this.#openSnapshot();
		try {
			const counts = /* @__PURE__ */ new Map();
			for (const segment of snapshot.segments) counts.set(segment.table, (counts.get(segment.table) ?? 0) + 1);
			if (![...counts.values()].some((count) => count >= this.#autoCompactMinSegments)) return;
		} finally {
			await snapshot.close();
		}
		await this.#runCompaction(false);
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
	* テーブルごとに、メタデータの更新時刻が指定した時刻以前である最も新しい
	* バージョンを選ぶ。その時刻より後に作られたテーブルは含まれない。
	*/
	async #loadRecordsAt(timestampMs) {
		const records = /* @__PURE__ */ new Map();
		for (const table of this.#tables.keys()) {
			const versions = await this.#catalog.listVersions(table);
			let found;
			for (const record of versions) if (lastUpdatedMsOf(record) <= timestampMs) found = record;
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
	* カタログに保存しているスキーマに対して、登録しようとしているスキーマがどう違うかを返す
	*
	* 同じなら `same`、末尾への NULL を許容するカラムの追加なら `extend`、
	* それ以外の変更は `mismatch` である。
	*/
	async #schemaChangeOf(name, fields, defaults) {
		const record = await this.#catalog.load(name);
		if (record === void 0) return "same";
		if (await matchesIcebergSchema(record, fields)) return "same";
		const current = userFieldsOfMetadata(record.metadataBytes);
		if (current === void 0 || !fieldsExtend(current, fields)) return "mismatch";
		for (const field of fields.slice(current.length)) if (!field.nullable && defaults[field.name] === void 0) return "mismatch";
		return "extend";
	}
	/**
	* カタログに保存しているスキーマと、登録しようとしているスキーマが同じかどうかを確かめる
	*
	* Iceberg のスキーマは field ID でカラムを識別する。違うスキーマで登録し直すと、
	* 同じ field ID が別のカラムを指すことになり、過去のデータを誤って読む。
	*/
	async #ensureSchemaMatches(name, fields) {
		const record = await this.#catalog.load(name);
		if (record === void 0) return;
		if (!await matchesIcebergSchema(record, fields)) throw new SchemaMismatchError(name);
	}
	/**
	* カタログに記録した shredding の構成と、登録しようとしている構成が同じか確かめる
	*
	* 構成が変わると、既存ファイルの `typed_value` の持ち方が新しく書くファイルと食い違う。
	*/
	async #ensureShreddingMatches(name, schema) {
		const record = await this.#catalog.load(name);
		if (record === void 0) return;
		const recorded = shreddedColumnsOf(record.metadataBytes);
		const requested = [...jsonShreddedKeysOf(schema, jsonColumnsOf(schema))];
		if (recorded === void 0) {
			if (requested.length > 0) throw new SchemaMismatchError(name);
			return;
		}
		if (recorded.length !== requested.length || recorded.some((key) => !requested.includes(key))) throw new SchemaMismatchError(name);
	}
	/** テーブル 1 つ分の既存ファイルを、新しいスキーマで書き直す */
	async #rewriteTableSchema(table, record, schema, defaults, rewrittenPaths) {
		if (record.dataFiles.length === 0) return;
		const lineage = lineageOf(record, table);
		const partitions = /* @__PURE__ */ new Map();
		for (const file of record.dataFiles) {
			const key = `${file.partitionMs}/${file.partitionStartMs}`;
			const paths = partitions.get(key) ?? [];
			paths.push(file.relativePath);
			partitions.set(key, paths);
		}
		for (const paths of partitions.values()) {
			if ((await this.#store.rewriteSegments(table, paths, fieldsOf(schema), defaults, lineage)).compacted === 0) throw new Error(`cannot rewrite a table for a schema change: table=${table}`);
			for (const path of paths) rewrittenPaths.add(path);
		}
	}
	/**
	* スキーマを広げたテーブルの既存ファイルを、新しいスキーマで書き直す
	*
	* 公開はしない。呼び出し側が、返したスナップショットを閉じる。
	*/
	async #rewriteSchemas() {
		const before = await this.#store.snapshotWithoutLease();
		let after;
		try {
			const previousRecords = await this.#loadRecords();
			const currentPaths = /* @__PURE__ */ new Set();
			for (const record of previousRecords.values()) for (const path of pathsOf(record)) currentPaths.add(path);
			const rewrittenPaths = /* @__PURE__ */ new Set();
			for (const table of this.#pendingSchemaChanges) {
				const record = previousRecords.get(table);
				const registered = this.#tables.get(table);
				if (record !== void 0 && registered?.kind === "scalar") await this.#rewriteTableSchema(table, record, registered.schema, registered.defaults, rewrittenPaths);
			}
			after = await this.#store.snapshotWithoutLease();
			const beforeIds = new Set(before.segments.map((segment) => segment.id));
			const outputs = after.segments.filter((segment) => !beforeIds.has(segment.id));
			const replaced = before.segments.filter((input) => currentPaths.has(input.path) && rewrittenPaths.has(input.path));
			return {
				previousRecords,
				before,
				after,
				outputs,
				replaced
			};
		} catch (error) {
			await after?.close();
			const interrupted = await this.#store.snapshotWithoutLease();
			let outputPaths;
			try {
				outputPaths = interrupted.segments.filter((segment) => !before.segments.some((previous) => previous.id === segment.id) && this.#tables.has(segment.table)).map((segment) => segment.path);
			} finally {
				await interrupted.close();
			}
			await retireFailedRewriteOutputs(this.#catalog, this.#store, outputPaths);
			await before.close();
			throw error;
		}
	}
	/**
	* スキーマを広げたテーブルの既存ファイルを、新しいスキーマで書き直して公開する
	*
	* 現在のスナップショットのファイルがすべて新しいスキーマになるよう、すべてのパーティションを
	* 書き直す。元のファイルは、過去の版が参照しなくなるまで残す。
	*/
	async #rewriteSchemasAndPublish() {
		const rewrite = await this.#rewriteSchemas();
		try {
			const currentPaths = /* @__PURE__ */ new Set();
			for (const record of rewrite.previousRecords.values()) for (const path of pathsOf(record)) currentPaths.add(path);
			const replacedIds = new Set(rewrite.replaced.map((segment) => segment.id));
			const catalogSegments = [...rewrite.before.segments.filter((segment) => currentPaths.has(segment.path) && !replacedIds.has(segment.id)), ...rewrite.outputs];
			await this.#publishCompaction(rewrite.previousRecords, rewrite.after, catalogSegments, rewrite.outputs, rewrite.replaced);
		} finally {
			await rewrite.after.close();
			await rewrite.before.close();
		}
	}
	/** カタログの書き込みロックの下で、新しい版、期限切れの版、削除待ちを原子的に更新する */
	async #publishAndExpire(records, expiredByAge = /* @__PURE__ */ new Map(), unusedPaths = /* @__PURE__ */ new Set()) {
		const publications = new Map(records.map((record) => [record.table, record]));
		const tables = /* @__PURE__ */ new Set([...await this.#catalog.listTables(), ...publications.keys()]);
		const expiredVersions = /* @__PURE__ */ new Map();
		const candidates = new Set(unusedPaths);
		const referenced = /* @__PURE__ */ new Set();
		for (const table of tables) {
			const publication = publications.get(table);
			const current = publication ?? await this.#catalog.load(table);
			const byAge = expiredByAge.get(table);
			const versions = await this.#catalog.listVersions(table);
			const retained = versions.filter((record) => byAge?.has(record.version) !== true);
			const removed = new Set(publication === void 0 ? [] : retained.slice(0, Math.max(0, retained.length - this.#snapshotRetentionCount + 1)));
			const expired = [];
			for (const record of versions) if (record.version !== current?.version && (byAge?.has(record.version) === true || removed.has(record))) {
				expired.push(record.version);
				for (const file of record.dataFiles) candidates.add(file.relativePath);
				for (const path of deletionVectorPathsOf(record)) candidates.add(path);
			} else {
				for (const file of record.dataFiles) referenced.add(file.relativePath);
				for (const path of deletionVectorPathsOf(record)) referenced.add(path);
			}
			for (const file of current?.dataFiles ?? []) referenced.add(file.relativePath);
			for (const path of deletionVectorPathsOf(current)) referenced.add(path);
			if (expired.length > 0) expiredVersions.set(table, expired);
		}
		for (const path of referenced) candidates.delete(path);
		if (records.length > 0 || expiredVersions.size > 0 || candidates.size > 0) await this.#catalog.publishMaintenance(records, expiredVersions, candidates);
	}
	/** 期限切れパーティションを新しい Iceberg スナップショットから外す */
	async #expireData() {
		const retention = this.#retention;
		if (retention === void 0) return;
		const clock = await this.#store.maintenanceClock();
		if (clock.elapsedMs < (retention.maxAgeMs ?? Number.POSITIVE_INFINITY) && !Object.values(retention.tableMaxAgeMs ?? {}).some((age) => clock.elapsedMs >= age)) return;
		const snapshot = await this.#store.snapshotWithoutLease();
		const expiredSegments = /* @__PURE__ */ new Set();
		try {
			for (const segment of snapshot.segments) {
				const deadline = expiryCutoffOf(retention, segment.table, clock);
				if (deadline !== void 0 && BigInt(segment.partitionStartMs) + BigInt(segment.partitionMs) <= deadline) expiredSegments.add(segment.path);
			}
		} finally {
			await snapshot.close();
		}
		const records = [];
		const expiredByAge = /* @__PURE__ */ new Map();
		for (const table of await this.#catalog.listTables()) {
			const deadline = expiryCutoffOf(retention, table, clock);
			const current = deadline === void 0 ? void 0 : await this.#catalog.load(table);
			if (deadline !== void 0 && current !== void 0) {
				const expired = (file) => {
					if (file.partitionStartMs !== void 0 && file.partitionMs !== void 0) return BigInt(file.partitionStartMs) + BigInt(file.partitionMs) <= deadline;
					const end = partitionEndOf(file.relativePath);
					return end !== void 0 && end <= deadline;
				};
				const versions = await this.#catalog.listVersions(table);
				const irrelevant = new Set(versions.filter((record) => record.dataFiles.some(expired)).map((record) => record.version));
				if (irrelevant.size > 0) expiredByAge.set(table, irrelevant);
				const removed = new Set(current.dataFiles.filter(expired).map((file) => file.relativePath));
				if (removed.size > 0) {
					const retained = this.#previousVersions(versions.filter((record) => !irrelevant.has(record.version)));
					records.push(await buildDeleteSnapshot(current, removed, retained));
				}
			}
		}
		if (records.length > 0 || expiredByAge.size > 0 || expiredSegments.size > 0) await this.#publishAndExpire(records, expiredByAge, expiredSegments);
	}
	/** 次の版を作った後も保持する過去版 */
	#previousVersions(versions) {
		return versions.slice(Math.max(0, versions.length - this.#snapshotRetentionCount + 1));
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
		if (this.#retention === void 0) {
			if ((await this.#catalog.retiredFiles()).length === 0) return;
		}
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("expire data");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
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
	async #publishCompaction(previousRecords, after, catalogSegments, outputs, replaced) {
		try {
			const publishedRecords = [];
			for (const [table, registered] of this.#tables) {
				const previous = previousRecords.get(table);
				const previousPaths = dataPathsOf(previous);
				const segments = catalogSegments.filter((segment) => segment.table === table);
				if (!(previousPaths.size === segments.length && segments.every((segment) => previousPaths.has(segment.path)))) {
					const version = (previous?.version ?? 0) + 1;
					const tableSnapshot = {
						segments,
						getFile: after.getFile,
						close: () => Promise.resolve()
					};
					const replacedOfTable = replaced.filter((segment) => segment.table === table);
					const outputsOfTable = outputs.filter((segment) => segment.table === table);
					const { rewrittenFiles, deleteFiles } = await this.#replacedArtifacts(table, previous, version, outputsOfTable, replacedOfTable);
					publishedRecords.push(await this.#buildRecord(table, registered, tableSnapshot, version, replacedOfTable, rewrittenFiles, deleteFiles));
				}
			}
			if (publishedRecords.length > 0) await this.#publishAndExpire(publishedRecords);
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
	async #buildCommitRecord(table, registered, snapshot, version, previous, replaced, outputs) {
		if (replaced.length === 0) return this.#buildRecord(table, registered, snapshot, version);
		const { rewrittenFiles, deleteFiles } = await this.#replacedArtifacts(table, previous, version, outputs, replaced);
		return this.#buildRecord(table, registered, snapshot, version, replaced, rewrittenFiles, deleteFiles);
	}
	/** テーブルのスキーマに応じた Iceberg のレコードを組み立てる */
	async #buildRecord(table, registered, snapshot, version, replaced, rewrittenFiles, deleteFilesOverride) {
		const versions = await this.#catalog.listVersions(table);
		const latestMetadata = versions.at(-1);
		const retained = this.#previousVersions(versions);
		const deletedFiles = replaced === void 0 || latestMetadata === void 0 ? [] : latestMetadata.dataFiles.filter((file) => replaced.some((segment) => segment.path === file.relativePath));
		let deleteFilesForBuild = deleteFilesOverride;
		if (deleteFilesForBuild === void 0 && replaced === void 0 && latestMetadata?.deleteFiles !== void 0) deleteFilesForBuild = latestMetadata.deleteFiles;
		return toIcebergCatalogRecord(await buildIcebergFromFields({
			directory: this.#directory,
			table,
			snapshot,
			version,
			fields: registered.kind === "scalar" ? fieldsOf(registered.schema) : fieldsForJson(registered.schema),
			...latestMetadata === void 0 ? {} : { previous: latestMetadata },
			retained,
			...rewrittenFiles === void 0 ? {} : { rewrittenFiles },
			...deleteFilesForBuild === void 0 ? {} : { deleteFiles: deleteFilesForBuild },
			...replaced === void 0 ? {} : {
				operation: "replace",
				deleted: deletedFilesOf(replaced),
				deletedFiles
			},
			properties: shreddingPropertiesOf(registered)
		}));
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
			await this.#expireData();
			await this.#reclaimFiles();
			await this.#store.commit();
			if (this.#retention !== void 0) {
				await this.#expireData();
				await this.#reclaimFiles();
			}
			const schemaRewrite = this.#pendingSchemaChanges.size > 0 ? await this.#rewriteSchemas() : void 0;
			let previousRecords;
			if (schemaRewrite === void 0) previousRecords = await this.#loadRecords();
			else {
				const { before, after, previousRecords: records } = schemaRewrite;
				await before.close();
				await after.close();
				previousRecords = records;
			}
			const replacedPaths = new Set((schemaRewrite?.replaced ?? []).map((segment) => segment.path));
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
			try {
				const currentSegments = snapshot.segments.filter((segment) => dataPathsOf(previousRecords.get(segment.table)).has(segment.path));
				const uncoveredSegments = snapshot.segments.filter((segment) => !retainedPaths.has(segment.path));
				const rewriteOutputPaths = new Set((schemaRewrite?.outputs ?? []).map((segment) => segment.path));
				const covered = uncoveredSegments.filter((segment) => !rewriteOutputPaths.has(segment.path) && currentSegments.some((current) => rangesOverlap(current, segment)));
				const coveredIds = new Set(covered.map((segment) => segment.id));
				const coveredPaths = covered.map((segment) => segment.path);
				if (coveredPaths.length > 0) await this.#publishAndExpire([], /* @__PURE__ */ new Map(), new Set(coveredPaths));
				const records = [];
				for (const [table, registered] of this.#tables) {
					const previous = previousRecords.get(table);
					const previousPaths = dataPathsOf(previous);
					const segments = snapshot.segments.filter((segment) => {
						if (segment.table !== table) return false;
						const { path } = segment;
						if (replacedPaths.has(path)) return false;
						if (previousPaths.has(path)) return true;
						return !retainedPaths.has(path) && !coveredIds.has(segment.id);
					});
					const currentPaths = new Set(segments.map((segment) => segment.path));
					const unchanged = previousPaths.size === currentPaths.size && [...currentPaths].every((path) => previousPaths.has(path));
					const schemaChanged = this.#pendingSchemaChanges.has(table) && previous !== void 0;
					if (!unchanged || schemaChanged) {
						const tableSnapshot = {
							segments,
							getFile: snapshot.getFile,
							close: () => Promise.resolve()
						};
						const version = (previous?.version ?? 0) + 1;
						records.push(await this.#buildCommitRecord(table, registered, tableSnapshot, version, previous, replacedByTable.get(table) ?? [], outputsByTable.get(table) ?? []));
					}
				}
				if (records.length > 0) await this.#publishAndExpire(records);
				this.#pendingSchemaChanges.clear();
			} catch (error) {
				const outputPaths = (schemaRewrite?.outputs ?? []).map((segment) => segment.path);
				await retireFailedRewriteOutputs(this.#catalog, this.#store, outputPaths);
				throw error;
			} finally {
				await snapshot.close();
			}
			await this.#reclaimFiles();
		} finally {
			await release();
		}
	}
	/**
	* カタログが参照しているセグメントだけを返す
	*
	* カタログに記録がないテーブルは含まれない。返した一覧を閉じるまで、カタログの
	* 読み取りロックと、基になるストアの読み取りロックを保持する。
	*
	* バージョンを指定した場合は、保持しているそのバージョンのスナップショットを返す。
	* 期限切れになったバージョンは読めず、[`SnapshotVersionNotFoundError`] になる。
	*/
	snapshot(version) {
		return this.#openSnapshot(version);
	}
	/**
	* 指定した時刻以前の最新のスナップショットを返す
	*
	* Iceberg のメタデータに書いた更新時刻が、指定した時刻以前である最も新しい
	* スナップショットを返す。保持しているスナップショットがすべて指定した時刻より
	* 新しい場合は、[`SnapshotAtNotFoundError`] になる。
	*/
	snapshotAt(timestampMs) {
		return this.#openSnapshotAt(timestampMs);
	}
	/** スナップショットを開く。Iceberg の構造を扱う内部の入口 */
	#openSnapshot(version) {
		return this.#openSnapshotWith(async () => {
			const records = await this.#loadRecords(version);
			if (version !== void 0 && records.size === 0 && this.#tables.size > 0) throw new SnapshotVersionNotFoundError(version);
			return records;
		});
	}
	/** 指定した時刻以前の最新のスナップショットを開く */
	#openSnapshotAt(timestampMs) {
		if (!Number.isSafeInteger(timestampMs) || timestampMs < 0) return Promise.reject(/* @__PURE__ */ new RangeError(`invalid timestampMs: expected a non-negative safe integer, actual=${timestampMs}`));
		return this.#openSnapshotWith(async () => {
			const records = await this.#loadRecordsAt(timestampMs);
			if (records.size === 0 && this.#tables.size > 0) throw new SnapshotAtNotFoundError(timestampMs);
			return records;
		});
	}
	/** レコードを解決してスナップショットを開く */
	async #openSnapshotWith(resolveRecords) {
		if (this.#closed) throw new Error("store is closed");
		const release = await this.#withCatalogLockStep(() => acquireCatalogReadLock(this.#catalogLock));
		let inner;
		try {
			inner = await this.#store.snapshot();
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
			return {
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
	async withSnapshot(operation) {
		const snapshot = await this.#openSnapshot();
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
		return this.#runCompaction(true);
	}
	/**
	* コンパクションを 1 回実行する
	*
	* `maintainBefore` が false の場合は、コンパクションの前に期限切れと回収を行わない。
	* 自動の周期では、直前に commit が同じ保守を行っているため、重ねて走らせない。
	*/
	async #runCompaction(maintainBefore) {
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("compact");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			if (maintainBefore) {
				await this.#expireData();
				await this.#reclaimFiles();
			}
			const result = await this.#compactUnderCatalogLock();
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
			});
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
		});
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
		const snapshot = await this.snapshot();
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
		const snapshot = await this.snapshot();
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
		const registered = this.#tables.get(tableName);
		if (registered === void 0) throw new Error(`table is not registered: table=${tableName}`);
		const buildFields = registered.kind === "scalar" ? fieldsOf(registered.schema) : fieldsForJson(registered.schema);
		const release = await this.#withCatalogLockStep(() => {
			if (hasOpenCatalogReadLock(this.#catalogLock)) throw new SnapshotOpenError("deleteWhere");
			return acquireWriteLock(this.#catalogLock);
		});
		try {
			const record = await this.#catalog.load(tableName);
			if (record === void 0) return 0;
			const versions = await this.#catalog.listVersions(tableName);
			const retained = this.#previousVersions(versions);
			const inner = await this.#store.snapshot();
			try {
				const tableSegments = inner.segments.filter((segment) => segment.table === tableName);
				const existing = await readDeletionPositions(this.#directory, record.deleteFiles ?? []);
				const scanFields = registered.kind === "scalar" ? catalogFieldsOf(record, registered.schema) : jsonColumnsOf(registered.schema);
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
				const tableSnapshot = {
					segments: tableSegments,
					getFile: inner.getFile,
					close: () => Promise.resolve()
				};
				const built = await buildIcebergFromFields({
					directory: this.#directory,
					table: tableName,
					snapshot: tableSnapshot,
					version: record.version + 1,
					previous: record,
					retained,
					fields: buildFields,
					operation: "delete",
					deleteFiles
				});
				await this.#publishAndExpire([toIcebergCatalogRecord(built)]);
				return scan.newlyDeleted;
			} finally {
				await inner.close();
			}
		} finally {
			await release();
		}
	}
	/** カタログを排他している間に、読み取り用のファイルを残したまま 1 組を書き直す */
	async #compactUnderCatalogLock() {
		const before = await this.#store.snapshot();
		try {
			if (this.#pendingSchemaChanges.size > 0) {
				await this.#rewriteSchemasAndPublish();
				this.#pendingSchemaChanges.clear();
			}
			const previousRecords = await this.#loadRecords();
			const retainedPaths = await this.#retainedPathsOf();
			const currentPaths = /* @__PURE__ */ new Set();
			for (const record of previousRecords.values()) for (const path of dataPathsOf(record)) currentPaths.add(path);
			if (before.segments.some((segment) => this.#tables.has(segment.table) && !retainedPaths.has(segment.path))) throw new UnpublishedSegmentsError();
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
			const result = await this.#store.rewrite([...rewriteTables], lineage);
			if (result.compacted === 0 && result.replaced === 0) return result;
			const after = await this.#store.snapshotWithoutLease();
			try {
				const beforeIds = new Set(before.segments.map((segment) => segment.id));
				const outputs = after.segments.filter((segment) => !beforeIds.has(segment.id));
				const replaced = before.segments.filter((input) => currentPaths.has(input.path) && outputs.some((output) => output.table === input.table && output.partitionMs === input.partitionMs && output.partitionStartMs === input.partitionStartMs && input.sequence >= output.sequence && input.lastSequence <= output.lastSequence));
				const replacedIds = new Set(replaced.map((segment) => segment.id));
				const catalogSegments = [...before.segments.filter((segment) => currentPaths.has(segment.path) && !replacedIds.has(segment.id)), ...outputs];
				await this.#publishCompaction(previousRecords, after, catalogSegments, outputs, replaced);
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
		if (this.#autoCommitTimer !== void 0) {
			clearInterval(this.#autoCommitTimer);
			this.#autoCommitTimer = void 0;
		}
		const releases = [...this.#snapshotReleases];
		this.#snapshotReleases.clear();
		await Promise.allSettled(releases.map((close) => close()));
		await this.#autoCommitTask;
		let committed = false;
		try {
			await this.commit();
			committed = true;
		} finally {
			try {
				await this.#store.close();
				if (committed) await navigator.locks.request(this.#catalogLock, { ifAvailable: true }, async (lock) => {
					if (lock !== null) await gcOrphanFiles(this.#directory, this.#catalog, this.#catalogName);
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
		if (file.firstRowId === void 0 || file.dataSequenceNumber === void 0 || file.partitionMs === void 0 || file.partitionStartMs === void 0) throw new Error(`cannot rewrite a table without lineage or partition: table=${table}`);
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
async function startupExpiryCandidatesOf(catalog, store, retention) {
	if (retention === void 0) return {
		partitions: 0,
		segments: 0,
		bytes: 0n
	};
	const { wallMs } = await store.maintenanceClock();
	const bootWall = BigInt(wallMs);
	const partitions = /* @__PURE__ */ new Set();
	let segments = 0;
	let bytes = 0n;
	for (const table of await catalog.listTables()) {
		const age = retentionAgeOf(retention, table);
		const record = age === void 0 ? void 0 : await catalog.load(table);
		if (record !== void 0 && age !== void 0) {
			const deadline = bootWall - BigInt(age);
			for (const file of record.dataFiles) {
				const end = partitionEndOf(file.relativePath);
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
export { JsonTable, SchemaMismatchError, SnapshotAtNotFoundError, SnapshotOpenError, SnapshotVersionNotFoundError, IcebergStore as Store, Table, UnpublishedSegmentsError, UnsupportedFormatError, isStoreRetentionConflictError };
