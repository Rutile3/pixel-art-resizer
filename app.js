"use strict";

(() => {
    const MAX_INPUT_SIZE = 2048;
    const MAX_OUTPUT_SIZE = 4096;
    const DOWNLOAD_URL_REVOKE_DELAY_MS = 1500;
    const DOWNLOAD_COMPLETE_DELAY_MS = 500;
    const DOWNLOAD_STATE = {
        IDLE: { label: "ダウンロード", disabled: false },
        DOWNLOADING: { label: "ダウンロード中…", disabled: true },
        COMPLETED: { label: "ダウンロード完了", disabled: true },
    };

    const byId = id => document.getElementById(id);
    const file = byId("file");
    const drop = byId("drop");
    const src = byId("src");
    const dst = byId("dst");
    const scale = byId("scale");
    const format = byId("format");
    const quality = byId("quality");
    const download = byId("download");
    const ichimatsuToggle = byId("ichimatsuToggle");
    const fitPreview = byId("fitPreview");
    const meta = byId("meta");
    const loadError = byId("loadError");
    const error = byId("error");
    let imageName = "";
    /** @type {HTMLImageElement|null} 最後に読み込みを開始した画像。読み込み完了後は null。 */
    let pending = null;
    /** 変換中と要求完了後の待機中は、プレビューが更新されても再押下を禁止する。 */
    let downloadState = DOWNLOAD_STATE.IDLE;
    /** 保存開始後に画像や出力設定が変わったかを判定するための更新番号。 */
    let outputRevision = 0;

    /**
     * 入力寸法と倍率から、出力寸法または保存できない理由を返す。
     * @param {number} inputWidth 入力画像の幅（px）
     * @param {number} inputHeight 入力画像の高さ（px）
     * @param {number} factor 拡大倍率
     * @returns {{width: number, height: number} | {error: string}}
     */
    function calculateOutputSize(inputWidth, inputHeight, factor) {
        if (!Number.isInteger(factor) || factor < 1) {
            return { error: "倍率には1以上の整数を入力してください。" };
        }
        const width = inputWidth * factor;
        const height = inputHeight * factor;
        if (Math.max(width, height) > MAX_OUTPUT_SIZE) {
            const maxScale = Math.floor(MAX_OUTPUT_SIZE / Math.max(inputWidth, inputHeight));
            const limit = MAX_OUTPUT_SIZE.toLocaleString("ja-JP");
            return { error: `出力の幅と高さの上限は各 ${limit} px です。倍率を ${maxScale} 倍以下に下げてください。` };
        }
        return { width, height };
    }

    function drawPreview(width, height) {
        dst.width = width;
        dst.height = height;
        const ctx = dst.getContext("2d");
        // Canvas のサイズ変更で描画設定が初期化されるため、毎回ここで補間を無効にする。
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(src, 0, 0, width, height);
    }

    /** 保存処理の状態と現在のプレビューの有効性をボタンに反映する。 */
    function syncDownloadButton() {
        download.disabled = downloadState.disabled || pending !== null || dst.hidden;
        download.textContent = downloadState.label;
    }

    /** 古い保存結果による警告の上書きを防ぎ、前の出力に対するエラーを消す。 */
    function markOutputChanged() {
        outputRevision++;
        error.textContent = "";
    }

    /** 形式や品質の変更では、倍率や寸法の警告を維持する。 */
    function onEncodingChange() {
        if (!dst.hidden) markOutputChanged();
    }

    /** 出力をいったん無効にし、有効なプレビューを描画できた場合だけ保存を許可する。 */
    function updatePreview() {
        markOutputChanged();
        dst.hidden = true;
        syncDownloadButton();
        dst.width = 0;
        if (src.hidden || pending) return;

        const factor = scale.valueAsNumber;
        const size = calculateOutputSize(src.width, src.height, factor);
        meta.textContent = `入力 ${src.width} × ${src.height} px`;
        if ("error" in size) {
            error.textContent = size.error;
            return;
        }
        const { width, height } = size;
        drawPreview(width, height);
        dst.hidden = false;
        meta.textContent += ` → 出力 ${width} × ${height} px（×${factor}）`;
        syncDownloadButton();
    }

    function showLoadError(message) {
        pending = null;
        // 保持した画像と現在の倍率で保存可否を再判定し、出力側の警告も残す。
        updatePreview();
        if (src.hidden) {
            meta.textContent = "画像を選択してください。";
        } else {
            message += " 直前に読み込んだ画像を表示しています。保存対象は上記のファイルです。";
        }
        loadError.textContent = message;
    }

    /** 拡張子や MIME タイプだけに頼らず、対応する4形式の識別子を先頭12バイトで確認する。 */
    async function hasSupportedHeader(input) {
        const bytes = new Uint8Array(await input.slice(0, 12).arrayBuffer());
        const header = String.fromCharCode(...bytes);
        return header.startsWith("\x89PNG\r\n\x1a\n")
            || header.startsWith("\xff\xd8\xff")
            || header.startsWith("GIF87a")
            || header.startsWith("GIF89a")
            || (header.startsWith("RIFF") && header.slice(8) === "WEBP");
    }

    /**
     * 画像を読み込んで入力用 Canvas に描画し、拡大プレビューを更新する。
     * 連続で画像を選択した場合は、最後に選択した画像の結果だけを反映する。
     *
     * @param {File|undefined} input 選択、ドロップ、貼り付けで取得した画像。未指定の場合は何もしない。
     * @returns {Promise<void>} 読み込み結果の処理が終わると完了する。
     */
    async function loadImage(input) {
        if (!input) return;
        const image = new Image();
        pending = image;
        markOutputChanged();
        syncDownloadButton();
        loadError.textContent = "";
        meta.textContent = "読み込み中…";
        let url;
        try {
            const supported = await hasSupportedHeader(input);
            if (pending !== image) return;
            if (!input.size) {
                showLoadError("ファイルが空です。画像データのあるファイルを選んでください。");
                return;
            }
            if (!supported) {
                showLoadError("対応形式を確認できません。PNG・JPEG・WebP・GIF の画像を選んでください。");
                return;
            }
            url = URL.createObjectURL(input);
            image.src = url;
            await image.decode();
            if (pending !== image) return;
            const { naturalWidth: width, naturalHeight: height } = image;
            if (width < 1 || height < 1) {
                showLoadError("画像の寸法が不正です。幅と高さがそれぞれ 1 px 以上の画像を選んでください。");
                return;
            }
            if (Math.max(width, height) > MAX_INPUT_SIZE) {
                showLoadError(`入力画像が大きすぎます。幅と高さがそれぞれ ${MAX_INPUT_SIZE.toLocaleString("ja-JP")} px 以下の画像を選んでください。`);
                return;
            }
            src.width = width;
            src.height = height;
            src.getContext("2d").drawImage(image, 0, 0);
            src.hidden = false;
            imageName = input.name.replace(/\.[^.]+$/, "") || "image";
            byId("filename").textContent = input.name;
            pending = null;
            updatePreview();
        } catch {
            if (pending !== image) return;
            showLoadError("画像を読み込めませんでした。ファイルが破損していないか確認し、別の画像を選んでください。");
        } finally {
            if (url) URL.revokeObjectURL(url);
        }
    }

    /** 保存用の画素を変えず、入力・出力のプレビュー枠に表示設定を反映する。 */
    function syncPreviewSettings() {
        document.querySelectorAll(".preview").forEach(panel => {
            panel.classList.toggle("ichimatsu", ichimatsuToggle.checked);
            panel.classList.toggle("fit", fitPreview.checked);
        });
    }

    function syncQuality() {
        quality.disabled = format.value !== "image/webp";
    }

    /**
     * 開始時点の画像と設定でダウンロードを要求し、成功時のみ完了表示を待つ。
     * @returns {Promise<void>} ボタンの状態を再判定した時点で完了する。
     */
    async function downloadImage() {
        if (download.disabled) return;
        if (!quality.disabled && !quality.reportValidity()) return;
        downloadState = DOWNLOAD_STATE.DOWNLOADING;
        syncDownloadButton();
        error.textContent = "";
        const revision = outputRevision;
        const type = format.value;
        const name = `${imageName}_x${scale.valueAsNumber}.${type.split("/")[1]}`;
        try {
            // toBlob は呼び出し時点の画素を使うため、変換中もプレビューを更新できる。
            const blob = await new Promise(resolve => dst.toBlob(resolve, type, quality.valueAsNumber));
            // 指定形式が未対応の場合、ブラウザが代わりに PNG を返すことがある。
            if (!blob || blob.type !== type) {
                throw new Error("指定形式で画像を生成できませんでした。");
            }
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = name;
            setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_URL_REVOKE_DELAY_MS);
            link.click();
            // ブラウザへのダウンロード要求後も、完了表示中は再押下を防ぐ。
            downloadState = DOWNLOAD_STATE.COMPLETED;
            syncDownloadButton();
            await new Promise(resolve => setTimeout(resolve, DOWNLOAD_COMPLETE_DELAY_MS));
        } catch {
            if (revision === outputRevision) {
                error.textContent = "画像を保存できませんでした。出力形式や倍率を変更してください。";
            }
        } finally {
            downloadState = DOWNLOAD_STATE.IDLE;
            syncDownloadButton();
        }
    }

    // イベント登録
    drop.addEventListener("click", () => file.click());
    file.addEventListener("change", () => {
        loadImage(file.files[0]);
        // 同じファイルを再選択したときにも change イベントが発生するようにする。
        file.value = "";
    });
    drop.addEventListener("dragover", event => {
        event.preventDefault();
        drop.classList.add("drag");
    });
    drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
    drop.addEventListener("drop", event => {
        event.preventDefault();
        drop.classList.remove("drag");
        loadImage(event.dataTransfer.files[0]);
    });
    window.addEventListener("paste", event => {
        const files = [...event.clipboardData.files];
        const input = files.find(item => item.type.startsWith("image/") || !item.type);
        if (input) {
            event.preventDefault();
            loadImage(input);
        }
    });

    scale.addEventListener("input", updatePreview);
    document.querySelectorAll("[data-scale]").forEach(button => {
        button.addEventListener("click", () => {
            scale.value = button.dataset.scale;
            updatePreview();
        });
    });
    ichimatsuToggle.addEventListener("change", syncPreviewSettings);
    document.querySelectorAll('input[name="previewMode"]').forEach(option => {
        option.addEventListener("change", syncPreviewSettings);
    });
    format.addEventListener("change", syncQuality);
    format.addEventListener("change", onEncodingChange);
    quality.addEventListener("input", onEncodingChange);
    download.addEventListener("click", downloadImage);

    // 初期表示を各設定の状態に合わせる。
    syncPreviewSettings();
    syncQuality();
    syncDownloadButton();
})();
