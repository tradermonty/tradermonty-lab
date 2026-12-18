// Dedicated-worker build of the Ake worker for views where Web Locks never answer inside a SharedWorker.
// The page posts {__akeConnect:true} with a MessagePort; the shim turns it into the "connect" event the worker expects.
self.addEventListener("message", function first(e) { if (!e.data || !e.data.__akeConnect) return; self.removeEventListener("message", first); self.dispatchEvent(new MessageEvent("connect", { ports: [e.ports[0]] })); });
(() => {
  // worker.js
  var NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/u;
  function validateName(kind, name) {
    if (typeof name !== "string" || !NAME_PATTERN.test(name)) throw new RangeError(`invalid ${kind}: expected 1 to 64 characters of [A-Za-z0-9_-], actual=${JSON.stringify(name)}`);
  }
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
  var ActionKind = Object.freeze({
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
  var AppendOutcome = Object.freeze({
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
  var ColumnType = Object.freeze({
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
  var CompressionCodec = Object.freeze({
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
  var IcebergArtifacts = class IcebergArtifacts2 {
    static __wrap(ptr) {
      const obj = Object.create(IcebergArtifacts2.prototype);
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
  var JsonColumnType = Object.freeze({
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
  var NotificationKind = Object.freeze({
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
  var EngineFinalization = typeof FinalizationRegistry === "undefined" ? {
    register: () => {
    },
    unregister: () => {
    }
  } : new FinalizationRegistry((ptr) => wasm.__wbg_engine_free(ptr, 1));
  var IcebergArtifactsFinalization = typeof FinalizationRegistry === "undefined" ? {
    register: () => {
    },
    unregister: () => {
    }
  } : new FinalizationRegistry((ptr) => wasm.__wbg_icebergartifacts_free(ptr, 1));
  var ParquetFileFinalization = typeof FinalizationRegistry === "undefined" ? {
    register: () => {
    },
    unregister: () => {
    }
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
  var cachedBigInt64ArrayMemory0 = null;
  function getBigInt64ArrayMemory0() {
    if (cachedBigInt64ArrayMemory0 === null || cachedBigInt64ArrayMemory0.byteLength === 0) cachedBigInt64ArrayMemory0 = new BigInt64Array(wasm.memory.buffer);
    return cachedBigInt64ArrayMemory0;
  }
  var cachedBigUint64ArrayMemory0 = null;
  function getBigUint64ArrayMemory0() {
    if (cachedBigUint64ArrayMemory0 === null || cachedBigUint64ArrayMemory0.byteLength === 0) cachedBigUint64ArrayMemory0 = new BigUint64Array(wasm.memory.buffer);
    return cachedBigUint64ArrayMemory0;
  }
  var cachedDataViewMemory0 = null;
  function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || cachedDataViewMemory0.buffer.detached === void 0 && cachedDataViewMemory0.buffer !== wasm.memory.buffer) cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    return cachedDataViewMemory0;
  }
  var cachedFloat32ArrayMemory0 = null;
  function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    return cachedFloat32ArrayMemory0;
  }
  var cachedFloat64ArrayMemory0 = null;
  function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    return cachedFloat64ArrayMemory0;
  }
  var cachedInt32ArrayMemory0 = null;
  function getInt32ArrayMemory0() {
    if (cachedInt32ArrayMemory0 === null || cachedInt32ArrayMemory0.byteLength === 0) cachedInt32ArrayMemory0 = new Int32Array(wasm.memory.buffer);
    return cachedInt32ArrayMemory0;
  }
  function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
  }
  var cachedUint32ArrayMemory0 = null;
  function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    return cachedUint32ArrayMemory0;
  }
  var cachedUint8ArrayMemory0 = null;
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
      const ptr2 = malloc(buf.length, 1) >>> 0;
      getUint8ArrayMemory0().subarray(ptr2, ptr2 + buf.length).set(buf);
      WASM_VECTOR_LEN = buf.length;
      return ptr2;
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
  var cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
  cachedTextDecoder.decode();
  var MAX_SAFARI_DECODE_BYTES = 2146435072;
  var numBytesDecoded = 0;
  function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
      cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
      cachedTextDecoder.decode();
      numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
  }
  var cachedTextEncoder = new TextEncoder();
  if (!("encodeInto" in cachedTextEncoder)) cachedTextEncoder.encodeInto = function(arg, view) {
    const buf = cachedTextEncoder.encode(arg);
    view.set(buf);
    return {
      read: arg.length,
      written: buf.length
    };
  };
  var WASM_VECTOR_LEN = 0;
  var wasm;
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
        case "default":
          return true;
      }
      return false;
    }
  }
  var __wbg_init_promise;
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
      if (Object.getPrototypeOf(module_or_path) === Object.prototype) ({ module_or_path } = module_or_path);
      else console.warn("using deprecated parameters for the initialization function; pass a single object instead");
    }
    const imports = __wbg_get_imports();
    if (typeof module_or_path === "string" || typeof Request === "function" && module_or_path instanceof Request || typeof URL === "function" && module_or_path instanceof URL) module_or_path = fetch(module_or_path);
    const { instance, module } = await __wbg_load(await module_or_path, imports);
    return __wbg_finalize_init(instance, module);
  }
  var UTF8_MAX_BYTES_PER_UNIT = 3;
  var COLUMN_TYPES = {
    boolean: ColumnType.Boolean,
    int32: ColumnType.Int32,
    int64: ColumnType.Int64,
    float32: ColumnType.Float32,
    float64: ColumnType.Float64,
    binary: ColumnType.Binary,
    string: ColumnType.String
  };
  var JSON_COLUMN_TYPES = {
    boolean: JsonColumnType.Boolean,
    int64: JsonColumnType.Int64,
    float64: JsonColumnType.Float64,
    string: JsonColumnType.String,
    timestampRfc3339: JsonColumnType.TimestampRfc3339,
    timestampUnixSeconds: JsonColumnType.TimestampUnixSeconds,
    timestampUnixMilliseconds: JsonColumnType.TimestampUnixMillis
  };
  var COMPRESSION_CODECS = {
    uncompressed: CompressionCodec.Uncompressed,
    zstd: CompressionCodec.Zstd
  };
  var instantiation;
  var panicReport;
  var panicListeners = /* @__PURE__ */ new Set();
  async function instantiate(wasm2) {
    instantiation ??= (async () => {
      await __wbg_init({ module_or_path: wasm2 });
    })();
    try {
      await instantiation;
    } catch (error) {
      instantiation = void 0;
      throw error;
    }
  }
  function ensureNotPanicked() {
    if (panicReport !== void 0) throw new Error(`wasm instance is unusable after a panic or trap: message=${panicReport}`);
  }
  function fatalMessage(error) {
    if (panicked()) try {
      return panic_message();
    } catch {
      return "message is unavailable";
    }
    if (error instanceof WebAssembly.RuntimeError) return `trapped without a panic record: ${error.message}`;
  }
  function reportPanic(error) {
    if (panicReport !== void 0) return;
    const message = fatalMessage(error);
    if (message === void 0) return;
    panicReport = message;
    const listeners = [...panicListeners];
    panicListeners.clear();
    for (const listener of listeners) listener(message);
  }
  function call(body) {
    ensureNotPanicked();
    try {
      return body();
    } catch (error) {
      reportPanic(error);
      throw error;
    }
  }
  var AkeEngine = class AkeEngine2 {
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
    static async create(wasm2, options, onPanic) {
      const partitionMs = options.partitionMs ?? 36e5;
      const retention = normalizeRetention(options.retention, partitionMs);
      const tables = Object.entries(retention?.tableMaxAgeMs ?? {});
      await instantiate(wasm2);
      const clock = options.initialClock ?? {
        wallMs: Date.now(),
        monotonicMs: performance.now()
      };
      const engine = call(() => new Engine(options.rowGroupTargetBytes, options.rowGroupIntervalMs, options.segmentMaxBytes, options.segmentIntervalMs, options.maxPendingIoBytes, options.compactionMinSegments, COMPRESSION_CODECS[options.compression], options.statistics, partitionMs, clock.wallMs, clock.monotonicMs, tables.map(([name]) => name), Float64Array.from(tables, ([, age]) => age), retention?.maxAgeMs, options.keepSupersededSegments ?? false));
      return new AkeEngine2(engine, onPanic);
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
    createTable(name, fields) {
      return call(() => {
        const engine = this.#engine;
        engine.schemaClear();
        for (const field of fields) engine.schemaAdd(field.name, COLUMN_TYPES[field.type], field.nullable);
        return engine.createTable(name);
      });
    }
    /** テーブルのスキーマを、末尾へのカラム追加で広げる */
    alterTable(table, fields) {
      call(() => {
        const engine = this.#engine;
        engine.schemaClear();
        for (const field of fields) engine.schemaAdd(field.name, COLUMN_TYPES[field.type], field.nullable);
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
          case AppendOutcome.Appended:
            return "ok";
          case AppendOutcome.Backpressure:
            return "backpressure";
        }
      });
    }
    /**
    * JSON のテキストを行として取り込むテーブルを作り、その ID を返す
    *
    * `payload` は、テキストの全体を入れる VARIANT のカラムの名前である。
    */
    createJsonTable(name, columns, payload, shredded) {
      return call(() => {
        const engine = this.#engine;
        engine.jsonMappingClear();
        for (const column of columns) engine.jsonMappingAdd(column.name, column.key, JSON_COLUMN_TYPES[column.type], column.nullable);
        for (const key of shredded) engine.jsonShreddingAdd(key);
        return engine.createJsonTable(name, payload);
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
          case AppendOutcome.Appended:
            return {
              status: "ok",
              rejected
            };
          case AppendOutcome.Backpressure:
            return {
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
          case ActionKind.List:
            return {
              kind: "list",
              operation
            };
          case ActionKind.Create:
            return {
              kind: "create",
              operation,
              path: engine.actionPath()
            };
          case ActionKind.Write:
            return {
              kind: "write",
              operation,
              path: engine.actionPath(),
              offset: engine.actionOffset(),
              bytes: engine.takeActionBytes()
            };
          case ActionKind.Sync:
            return {
              kind: "sync",
              operation,
              path: engine.actionPath()
            };
          case ActionKind.Rename:
            return {
              kind: "rename",
              operation,
              from: engine.actionPath(),
              to: engine.actionRenameTarget()
            };
          case ActionKind.Delete:
            return {
              kind: "delete",
              operation,
              path: engine.actionPath()
            };
          case ActionKind.Read:
            return {
              kind: "read",
              operation,
              path: engine.actionPath()
            };
          case ActionKind.DeleteDirectory:
            return {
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
          case NotificationKind.Ready:
            return {
              kind: "ready",
              deletedIncompleteSegments: engine.notificationDeletedSegments(),
              deletedSupersededSegments: engine.notificationSupersededSegments(),
              startupExpiryCandidates: {
                partitions: engine.notificationExpiryCandidatePartitions(),
                segments: engine.notificationExpiryCandidateSegments(),
                bytes: engine.notificationExpiryCandidateBytes()
              }
            };
          case NotificationKind.RecoveryFailed:
            return {
              kind: "recoveryFailed",
              reason: engine.notificationRecoveryReason()
            };
          case NotificationKind.SegmentSealed:
            return {
              kind: "segmentSealed",
              path: engine.notificationPath(),
              rows: engine.notificationRows(),
              bytes: engine.notificationBytes()
            };
          case NotificationKind.SegmentFailed:
            return {
              kind: "segmentFailed",
              table: engine.notificationTable(),
              path: engine.notificationPath(),
              lostRows: engine.notificationRows()
            };
          case NotificationKind.CommitCompleted:
            return {
              kind: "commitCompleted",
              commit: engine.notificationCommit()
            };
          case NotificationKind.CommitFailed:
            return {
              kind: "commitFailed",
              commit: engine.notificationCommit()
            };
          case NotificationKind.CompactionCompleted:
            return {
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
          case NotificationKind.CompactionCancelledByRetention:
            return { kind: "compactionCancelledByRetention" };
          case NotificationKind.PartitionDropped:
            return {
              kind: "partitionDropped",
              table: engine.notificationPartitionTable(),
              partitionStartMs: engine.notificationPartitionStartMs(),
              segments: engine.notificationPartitionSegments(),
              bytes: engine.notificationPartitionBytes()
            };
          case NotificationKind.PartitionDropFailed:
            return {
              kind: "partitionDropFailed",
              table: engine.notificationPartitionTable(),
              partitionStartMs: engine.notificationPartitionStartMs(),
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
        for (let index = 0; index < count; index += 1) segments.push({
          path: engine.segmentPath(index),
          table: engine.segmentTable(index),
          partitionMs: engine.segmentPartitionMs(index),
          partitionStartMs: engine.segmentPartitionStartMs(index),
          sequence: engine.segmentSequence(index),
          lastSequence: engine.segmentLastSequence(index),
          bytes: engine.segmentBytes(index),
          rows: engine.segmentRows(index)
        });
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
    rewrite(tables, lineage) {
      return call(() => this.#engine.rewrite(tables === void 0 ? void 0 : [...tables], lineage === void 0 ? void 0 : JSON.stringify(lineage)));
    }
    /** 指定したセグメントを、指定したスキーマで書き直す */
    rewriteSegments(table, paths, fields, defaults, lineage) {
      return call(() => {
        const engine = this.#engine;
        engine.schemaClear();
        for (const field of fields) {
          engine.schemaAdd(field.name, COLUMN_TYPES[field.type], field.nullable);
          const value = defaults[field.name];
          if (value !== void 0) engine.schemaSetDefault(field.name, COLUMN_TYPES[field.type], value);
        }
        return engine.rewriteSegments(table, [...paths], JSON.stringify(lineage));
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
        case "string":
          this.#addStrings(column.values);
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
  function actionPathOf(action) {
    return action.kind === "rename" ? action.from : action.path;
  }
  function isIncompletePath(path) {
    return path.endsWith(".tmp");
  }
  var EngineRunner = class EngineRunner2 {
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
    static async start(wasm2, storage, options, listener, deleteGuard = (operation) => operation()) {
      const holder = { runner: void 0 };
      try {
        const engine = await AkeEngine.create(wasm2, options, (message) => {
          holder.runner?.fail(/* @__PURE__ */ new Error(`wasm panicked: ${message}`));
        });
        const runner = new EngineRunner2(engine, storage, listener, deleteGuard);
        holder.runner = runner;
        await runner.pump();
        if (runner.#fatal !== void 0) throw runner.#fatal;
        const recovery = runner.#recovery;
        if (recovery === void 0) throw new Error("recovery failed: no result was reported");
        if (recovery.kind === "recoveryFailed") throw new Error(`recovery failed: ${recovery.reason}`);
        return {
          runner,
          deletedIncompleteSegments: recovery.deletedIncompleteSegments,
          startupExpiryCandidates: recovery.startupExpiryCandidates
        };
      } catch (error) {
        try {
          await (holder.runner === void 0 ? storage.close() : holder.runner.close());
        } catch {
        }
        throw error;
      }
    }
    /** テーブルを作る */
    createTable(name, fields) {
      this.#ensureUsable();
      this.#tables.set(name, this.#engine.createTable(name, fields));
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
    createJsonTable(name, columns, payload, shredded) {
      this.#ensureUsable();
      this.#tables.set(name, this.#engine.createJsonTable(name, columns, payload, shredded));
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
      const commit2 = this.#engine.commit();
      const { promise: completed, resolve, reject } = Promise.withResolvers();
      this.#commits.set(commit2, {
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
      const compacting = this.#compact();
      this.#compacting = compacting;
      try {
        return await compacting;
      } finally {
        this.#compacting = void 0;
      }
    }
    /**
    * 入力を残したまま、小さなセグメントをまとめて書き直す
    *
    * 出力を確定済みの一覧へ追加し、元のセグメントも一覧に残す。Iceberg のカタログを
    * 切り替えた後に finalize で元のセグメントを削除する。
    */
    async rewrite(tables, lineage) {
      this.#ensureUsable();
      if (this.#compacting !== void 0) return this.#compacting;
      const rewriting = this.#rewrite(tables, lineage);
      this.#compacting = rewriting;
      try {
        return await rewriting;
      } finally {
        this.#compacting = void 0;
      }
    }
    /**
    * 指定したセグメントを、指定したスキーマで書き直す
    *
    * スキーマは末尾へのカラム追加でなければならない。追加したカラムは NULL で埋める。
    * 元のセグメントは、カタログを新しいスナップショットへ切り替えた後に finalize で削除する。
    */
    async rewriteSegments(table, paths, fields, defaults, lineage) {
      this.#ensureUsable();
      const tableId = this.#tables.get(table);
      if (tableId === void 0) throw new RangeError(`unknown table: name=${table}`);
      if (this.#compacting !== void 0) return this.#compacting;
      const rewriting = this.#rewriteSegments(tableId, paths, fields, defaults, lineage);
      this.#compacting = rewriting;
      try {
        return await rewriting;
      } finally {
        this.#compacting = void 0;
      }
    }
    /** 指定したセグメントを、指定したスキーマで 1 回書き直す */
    async #rewriteSegments(tableId, paths, fields, defaults, lineage) {
      this.#ensureUsable();
      if (!this.#engine.isCompacting() && !this.#engine.rewriteSegments(tableId, paths, fields, defaults, lineage)) return {
        compacted: 0,
        replaced: 0
      };
      const { promise, resolve, reject } = Promise.withResolvers();
      this.#compactionWaiter = {
        resolve,
        reject
      };
      this.#schedule();
      const outcome = await promise;
      this.#ensureUsable();
      if (outcome.kind === "compactionCompleted") return {
        compacted: 1,
        replaced: outcome.replaced
      };
      if (outcome.kind === "compactionFailed" && outcome.skipped === void 0) throw new Error("compaction aborted: the input could not be compacted");
      return {
        compacted: 0,
        replaced: 0
      };
    }
    /** 入力を残したまま、コンパクションを 1 回行う */
    async #rewrite(tables, lineage) {
      this.#ensureUsable();
      if (!this.#engine.isCompacting() && !this.#engine.rewrite(tables, lineage)) return {
        compacted: 0,
        replaced: 0
      };
      const { promise, resolve, reject } = Promise.withResolvers();
      this.#compactionWaiter = {
        resolve,
        reject
      };
      this.#schedule();
      const outcome = await promise;
      this.#ensureUsable();
      if (outcome.kind === "compactionCompleted") return {
        compacted: 1,
        replaced: outcome.replaced
      };
      if (outcome.kind === "compactionFailed" && outcome.skipped === void 0) throw new Error("compaction aborted: the input could not be compacted");
      return {
        compacted: 0,
        replaced: 0
      };
    }
    /** まとめられるセグメントがなくなるまで書き直す */
    async #compact() {
      let compacted = 0;
      let replaced = 0;
      for (; ; ) {
        this.#ensureUsable();
        if (!this.#engine.isCompacting() && !this.#engine.compact()) return {
          compacted,
          replaced
        };
        const { promise, resolve, reject } = Promise.withResolvers();
        this.#compactionWaiter = {
          resolve,
          reject
        };
        this.#schedule();
        const outcome = await promise;
        if (outcome.kind === "compactionCompleted") {
          compacted += 1;
          replaced += outcome.replaced;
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
      for (; ; ) if (this.#pumping !== void 0) await this.#pumping;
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
        for (; ; ) {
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
      } catch {
      }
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
        case "rename":
          await this.#storage.rename(action.from, action.to);
      }
    }
    /** エンジンからの通知をすべて取り出して処理する */
    #drainNotifications() {
      for (; ; ) {
        const notification = this.#engine.pollNotification();
        if (notification === void 0) return;
        try {
          switch (notification.kind) {
            case "ready":
            case "recoveryFailed":
              this.#recovery = notification;
              break;
            case "segmentSealed":
              break;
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
            case "partitionDropFailed":
              this.#listener.onPartitionDropFailed?.(notification);
          }
        } catch {
        }
      }
    }
  };
  var LOCK_PREFIX = "ake:";
  var UNAVAILABLE = "unavailable";
  function storeLockName(directory) {
    return `${LOCK_PREFIX}${directory}`;
  }
  function snapshotLockName(directory) {
    return `${LOCK_PREFIX}snapshot:${directory}`;
  }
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
  function fieldsExtend(current, next) {
    return next.length > current.length && current.every((field, index) => {
      const other = next[index];
      return other !== void 0 && field.name === other.name && field.type === other.type && field.nullable === other.nullable;
    });
  }
  function tableDefinitionConflict(name) {
    return /* @__PURE__ */ new Error(`table is already open with a different definition: name=${name}`);
  }
  var SEALED_SEGMENT_PATTERN = /^tables\/(?<table>[A-Za-z0-9_-]{1,64})\/partition_ms=(?<width>[1-9][0-9]{0,19})\/partition_start_ms=(?<start>0|[1-9][0-9]{0,19})\/(?<first>[0-9]{6,20})(?:-(?<last>[0-9]{6,20}))?\.parquet$/u;
  var MAX_U64 = 18446744073709551615n;
  function parseSealedSegmentPath(path) {
    const match = SEALED_SEGMENT_PATTERN.exec(path);
    const groups = match?.groups;
    if (match?.[0] !== path || groups === void 0) return;
    const { table, width, start: start2, first, last } = groups;
    if (table === void 0 || width === void 0 || start2 === void 0 || first === void 0) return;
    const partitionMs = BigInt(width);
    const partitionStartMs = BigInt(start2);
    const firstSequence = BigInt(first);
    const lastSequence = last === void 0 ? firstSequence : BigInt(last);
    if (partitionMs > MAX_U64 || partitionStartMs > MAX_U64 || partitionStartMs % partitionMs !== 0n || lastSequence > MAX_U64 || firstSequence.toString().padStart(6, "0") !== first || last !== void 0 && (lastSequence <= firstSequence || lastSequence.toString().padStart(6, "0") !== last)) return;
    return {
      table,
      partitionMs,
      partitionStartMs
    };
  }
  var SEPARATOR = "/";
  var ICEBERG_CATALOG_FILE = "iceberg-catalog";
  function isNotFound(error) {
    return error instanceof DOMException && error.name === "NotFoundError";
  }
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
  function isMovable(handle2) {
    return "move" in handle2 && typeof handle2.move === "function";
  }
  var MAX_PENDING_WRITE_BYTES = 1048576;
  function splitPath(path) {
    const directories = path.split(SEPARATOR);
    const name = directories.pop();
    if (name === void 0 || name === "") throw new RangeError(`invalid path: expected a file path, actual=${JSON.stringify(path)}`);
    return {
      directories,
      name
    };
  }
  function validateDirectory(directory) {
    validateName("directory", directory);
  }
  async function directoryIsMissing(parent, name) {
    try {
      await parent.getDirectoryHandle(name);
      return false;
    } catch (error) {
      return isNotFound(error);
    }
  }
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
  var OpfsStorage = class OpfsStorage2 {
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
        return new OpfsStorage2(root, releaseLock);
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
            await stream.abort().catch(() => {
            });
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
        await OpfsStorage2.#walk(this.#root, "", entries);
        return entries;
      });
    }
    create(path) {
      return this.#enqueue(async () => {
        const { directories, name } = splitPath(path);
        const directory = await this.#directory(directories, true);
        const handle2 = await directory.getFileHandle(name, { create: true });
        const existing = this.#openFiles.get(path);
        if (existing?.stream !== void 0) await existing.stream.abort();
        this.#openFiles.delete(path);
        const stream = await handle2.createWritable({ keepExistingData: false });
        this.#openFiles.set(path, {
          directory,
          handle: handle2,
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
        } catch {
        }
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
        for (; ; ) {
          const task = this.#queue.shift();
          if (task === void 0) break;
          try {
            await task();
          } catch {
          }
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
        const start2 = first.offset;
        const chunks = [first.bytes];
        let end = start2 + first.bytes.length;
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
          const combined = new Uint8Array(end - start2);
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
          position: start2,
          data
        });
      }
    }
    /** ディレクトリの中のファイルを再帰的に列挙する */
    static async #walk(directory, prefix, entries) {
      for await (const [name, handle2] of directory.entries()) {
        const path = `${prefix}${name}`;
        if (handle2.kind === "directory") await OpfsStorage2.#walk(handle2, `${path}${SEPARATOR}`, entries);
        else {
          const file = await handle2.getFile();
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
  function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
  }
  function nameOf(error) {
    if (typeof error === "object" && error !== null) {
      const name = Reflect.get(error, "name");
      if (typeof name === "string" && name !== "") return name;
    }
    return "Error";
  }
  var RetentionConflictError = class extends Error {
    name = "RetentionConflictError";
  };
  var store;
  function respond(port, response) {
    port.postMessage(response);
  }
  function reportStorageError(clients, error, path) {
    const event = {
      type: "storageError",
      name: nameOf(error),
      message: messageOf(error),
      path
    };
    for (const client of clients.keys()) respond(client, event);
  }
  async function start(request, retention) {
    const response = await fetch(request.wasmUrl);
    if (!response.ok) throw new Error(`wasm could not be fetched: url=${request.wasmUrl}, status=${response.status}`);
    const wasm2 = await response.arrayBuffer();
    const storage = await OpfsStorage.open(request.directory);
    const { options } = request;
    if (request.icebergCatalogName !== void 0) try {
      await storage.bindIcebergCatalog(request.icebergCatalogName);
    } catch (error) {
      try {
        await storage.close();
      } catch {
      }
      throw error;
    }
    const clients = /* @__PURE__ */ new Map();
    const partitionMs = options.partitionMs ?? 36e5;
    const snapshotLock = snapshotLockName(request.directory);
    const deleteGuard = (operation) => navigator.locks.request(snapshotLock, { mode: "exclusive" }, operation);
    const wallMs = Date.now();
    const monotonicMs = Math.floor(performance.now());
    const engineOptions = {
      ...options,
      initialClock: {
        wallMs,
        monotonicMs
      },
      keepSupersededSegments: request.keepSupersededSegments,
      ...retention === void 0 ? {} : { retention }
    };
    const { runner, startupExpiryCandidates } = await EngineRunner.start(wasm2, storage, engineOptions, {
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
          droppedBeforeMs: dropped.partitionStartMs + partitionMs
        });
      },
      onPartitionDropFailed: (failed) => {
        for (const client of clients.keys()) respond(client, {
          type: "retentionDropFailed",
          table: failed.table,
          segments: failed.segments,
          bytes: failed.bytes,
          droppedBeforeMs: failed.partitionStartMs + partitionMs
        });
      }
    }, deleteGuard);
    const timer = setInterval(() => {
      try {
        runner.tick(performance.now());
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
      timer,
      clients,
      tables: /* @__PURE__ */ new Map(),
      closed: false
    };
  }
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
  function bindIcebergSettings(current, request) {
    const requested = request.icebergSettings;
    if (requested === void 0) return;
    if (current.icebergSettings === void 0) {
      current.icebergSettings = requested;
      return;
    }
    if (current.icebergSettings !== requested) throw new Error(`store is already open with different iceberg settings: expected=${current.icebergSettings}, actual=${requested}`);
  }
  async function bindIcebergCatalog(current, request) {
    const catalogName = request.icebergCatalogName;
    if (catalogName === void 0 || current.icebergCatalogName === catalogName) return;
    await current.storage.bindIcebergCatalog(catalogName);
    current.icebergCatalogName = catalogName;
  }
  function watchClient(port, clientLock) {
    const watch = async () => {
      try {
        await navigator.locks.request(clientLock, () => {
          enqueue(() => detachSilently(port));
        });
      } catch {
      }
    };
    watch();
  }
  async function open(port, request) {
    if (request.protocolVersion !== 7) throw new Error("incompatible store worker: reload the application with matching assets");
    if (store?.clients.has(port) === true) throw new Error("store is already open in this tab");
    const retention = request.retention === false ? void 0 : request.retention;
    if (store === void 0) store = await start(request, retention);
    else {
      ensureSameOptions(store, request);
      const expected = JSON.stringify(store.retention ?? false);
      const actual = JSON.stringify(retention ?? false);
      if (request.retention !== void 0 && expected !== actual) throw new RetentionConflictError(`store retention differs from the already open store: expected=${expected}, actual=${actual}`);
      await bindIcebergCatalog(store, request);
      bindIcebergSettings(store, request);
    }
    store.clients.set(port, /* @__PURE__ */ new Set());
    watchClient(port, request.clientLock);
    return {
      kind: "opened",
      protocolVersion: 7,
      startupExpiryCandidates: store.startupExpiryCandidates,
      retention: store.retention
    };
  }
  function openStore(port) {
    if (store?.clients.has(port) !== true) throw new Error("store is not open");
    return store;
  }
  function createTable(current, request) {
    const definition = tableDefinitionOf(request);
    const existing = current.tables.get(request.name);
    if (existing !== void 0) {
      if (existing.definition === definition) return;
      if (request.type === "createTable" && existing.fields !== void 0 && fieldsExtend(existing.fields, request.fields)) {
        current.runner.alterTable(request.name, request.fields);
        current.tables.set(request.name, {
          definition,
          fields: request.fields
        });
        return;
      }
      throw tableDefinitionConflict(request.name);
    }
    if (request.type === "createTable") {
      current.runner.createTable(request.name, request.fields);
      current.tables.set(request.name, {
        definition,
        fields: request.fields
      });
    } else {
      current.runner.createJsonTable(request.name, request.columns, request.payload, request.shredded);
      current.tables.set(request.name, { definition });
    }
  }
  function append(port, request) {
    try {
      if (openStore(port).runner.append(request.table, request.columns, performance.now()) === "backpressure") respond(port, {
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
  function appendJson(port, request) {
    try {
      const result = openStore(port).runner.appendJsonEncoded(request.table, request.data, request.lengths, performance.now());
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
  async function detach(port) {
    const current = store;
    if (current?.clients.delete(port) !== true || current.clients.size > 0) return;
    store = void 0;
    current.closed = true;
    clearInterval(current.timer);
    await current.runner.close();
  }
  async function detachSilently(port) {
    try {
      await detach(port);
    } catch {
    }
  }
  function handle(port, request) {
    switch (request.type) {
      case "open":
        return open(port, request);
      case "createTable":
      case "createJsonTable":
        createTable(openStore(port), request);
        return { kind: "done" };
      case "snapshot":
        return {
          kind: "snapshot",
          segments: openStore(port).runner.segments()
        };
    }
  }
  async function getFile(port, request) {
    const current = openStore(port);
    const file = await current.storage.getFile(request.path);
    if (openStore(port) !== current) throw new Error("store was closed while opening a segment");
    return {
      kind: "file",
      file
    };
  }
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
  async function deleteSealedFiles(current, paths) {
    const deleted = [];
    for (const path of paths) {
      if (current.closed) break;
      try {
        await current.storage.delete(path);
        deleted.push(path);
        await current.storage.pruneEmptySegmentPartition(path).catch(() => {
        });
      } catch (error) {
        reportStorageError(current.clients, error, path);
      }
    }
    return deleted;
  }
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
  function maintenanceClock(current) {
    return {
      wallMs: current.clock.wallMs,
      elapsedMs: Math.floor(performance.now()) - current.clock.monotonicMs
    };
  }
  function respondError(port, id, error) {
    const message = messageOf(error);
    if (error instanceof RetentionConflictError) respond(port, {
      type: "error",
      id,
      message,
      code: "retentionConflict"
    });
    else respond(port, {
      type: "error",
      id,
      message
    });
  }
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
      } catch {
      } finally {
        pending.delete(completed);
      }
    };
    forget();
  }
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
        case "compact":
          reply(port, request.id, async () => ({
            kind: "compacted",
            result: await openStore(port).runner.compact()
          }));
          break;
        case "rewrite":
          reply(port, request.id, async () => ({
            kind: "compacted",
            result: await openStore(port).runner.rewrite(request.tables, request.lineage)
          }));
          break;
        case "rewriteSegments":
          reply(port, request.id, async () => ({
            kind: "compacted",
            result: await openStore(port).runner.rewriteSegments(request.table, request.paths, request.fields, request.defaults, request.lineage)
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
        case "open":
        case "createTable":
        case "createJsonTable":
        case "snapshot":
          await reply(port, request.id, () => handle(port, request));
      }
    } catch (error) {
      respondError(port, request.id, error);
    }
  }
  var queue = Promise.resolve();
  function enqueue(task) {
    const run = async (previous) => {
      try {
        await previous;
      } catch {
      }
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
})();
