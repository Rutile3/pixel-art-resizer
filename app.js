"use strict";

(() => {
    const byId = id => document.getElementById(id);
    const file = byId("file");
    const drop = byId("drop");
    const src = byId("src");
    const dst = byId("dst");
    const scale = byId("scale");
    const format = byId("format");
    const quality = byId("quality");
    const download = byId("download");
    const meta = byId("meta");
    const error = byId("error");
    let imageName = "";
    let pending = null;

    function draw() {
        error.textContent = "";
        download.disabled = true;
        dst.hidden = true;
        dst.width = 0;
        if (src.hidden || pending) return;

        const factor = scale.valueAsNumber;
        const width = src.width * factor;
        const height = src.height * factor;
        meta.textContent = `入力 ${src.width} × ${src.height} px`;
        if (!scale.validity.valid) {
            error.textContent = "倍率には1以上の整数を入力してください。";
            return;
        }
        // 巨大な Canvas の確保を避ける。
        if (Math.max(width, height) > 16384 || width * height > 33554432) {
            error.textContent = "出力サイズが大きすぎます。倍率を下げるか、小さい画像を選んでください。";
            return;
        }
        dst.width = width;
        dst.height = height;
        const ctx = dst.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(src, 0, 0, width, height);
        dst.hidden = false;
        meta.textContent += ` → 出力 ${width} × ${height} px（×${factor}）`;
        download.disabled = false;
    }

    async function loadImage(input) {
        if (!input) return;
        const image = new Image();
        pending = image;
        download.disabled = true;
        error.textContent = "";
        meta.textContent = "読み込み中…";
        const url = URL.createObjectURL(input);
        try {
            image.src = url;
            await image.decode();
            if (pending !== image) return;
            src.width = image.naturalWidth;
            src.height = image.naturalHeight;
            src.getContext("2d").drawImage(image, 0, 0);
            src.hidden = false;
            imageName = input.name.replace(/\.[^.]+$/, "") || "image";
            byId("filename").textContent = input.name;
            pending = null;
            draw();
        } catch {
            if (pending !== image) return;
            pending = null;
            draw();
            if (src.hidden) meta.textContent = "画像を選択してください。";
            error.textContent = "画像を読み込めませんでした。別のファイルを選択してください。";
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    drop.addEventListener("click", () => file.click());
    file.addEventListener("change", () => {
        loadImage(file.files[0]);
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
        const input = [...event.clipboardData.files].find(item => item.type.startsWith("image/"));
        if (input) {
            event.preventDefault();
            loadImage(input);
        }
    });

    scale.addEventListener("input", draw);
    document.querySelectorAll("[data-scale]").forEach(button => {
        button.addEventListener("click", () => {
            scale.value = button.dataset.scale;
            draw();
        });
    });
    byId("ichimatsuToggle").addEventListener("change", event => {
        document.querySelectorAll(".preview").forEach(panel => {
            panel.classList.toggle("ichimatsu", event.target.checked);
        });
    });

    function syncQuality() {
        quality.disabled = format.value !== "image/webp";
    }
    format.addEventListener("change", syncQuality);
    syncQuality();

    download.addEventListener("click", () => {
        if (!quality.disabled && !quality.reportValidity()) return;
        error.textContent = "";
        const type = format.value;
        const name = `${imageName}_x${scale.valueAsNumber}.${type.split("/")[1]}`;
        dst.toBlob(blob => {
            if (!blob || blob.type !== type) {
                error.textContent = "画像を保存できませんでした。出力形式や倍率を変更してください。";
                return;
            }
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = name;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1500);
        }, type, quality.valueAsNumber);
    });
})();
