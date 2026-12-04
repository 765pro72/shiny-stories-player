// Audio controller. control('bgm'|'se'|'voice', url, fadeMs?) returns the
// playing IMediaInstance for voice (so AdvPlayer can wait for 'end').
class SoundController {
    constructor(opts = {}) {
        this._loader        = PIXI.Loader.shared;
        this._currentBgm    = null;
        this._currentBgmUrl = null;
        this._currentBgmSound = null;
        this._bgmPlayToken  = 0;
        this._currentSe     = null;
        this._currentVoice  = null;
        this._currentVoiceRes = null;
        this._currentLogVoice = null;
        this._bgmVolume   = opts.bgmVolume   ?? 0.5;
        this._seVolume    = opts.seVolume    ?? 1.0;
        this._voiceVolume = opts.voiceVolume ?? 1.0;

        if (PIXI.sound) PIXI.sound.volumeAll = opts.masterVolume ?? 0.4;
    }

    control(type, url, fadeTime, loop) {
        if (this._isCommand(url)) return this._controlCommand(type, url, fadeTime);
        // FAST mode disables se + voice playback (mirrors enza soundDisabled)
        if (this._soundDisabled && (type === 'voice' || type === 'se')) return null;
        switch (type) {
            case 'bgm':   this._playBgm(url, fadeTime); return null;
            case 'se':    this._playSe(url);            return null;
            case 'voice': return this._playVoice(url, !!loop);
        }
        return null;
    }

    setSoundDisabled(v) {
        this._soundDisabled = !!v;
        if (this._soundDisabled) { this.removeVoice(); this.removeSe(); }
    }

    removeSe() {
        if (this._currentSe) { try { this._currentSe.stop(); } catch(_){}; this._currentSe = null; }
    }

    removeVoice() {
        if (this._currentVoice) {
            try { this._currentVoice.stop(); } catch(_){};
            this._currentVoice = null;
            this._currentVoiceRes = null;
        }
    }

    removeLogVoice() {
        if (this._currentLogVoice) {
            try { this._currentLogVoice.stop(); } catch(_){};
            this._currentLogVoice = null;
        }
    }

    pauseSeAndVoice() {
        if (this._currentSe) {
            try { this._currentSe.stop(); } catch(_){}
            this._currentSe = null;
        }
        if (this._currentVoice) try { this._currentVoice.paused = true; } catch(_){}
    }
    resumeSeAndVoice() {
        if (this._currentVoice) try { this._currentVoice.paused = false; } catch(_){}
    }

    removeAll() {
        this.removeSe();
        this.removeVoice();
        this.removeLogVoice();
        this._bgmPlayToken++;
        this._stopBgmNow(this._currentBgm, this._currentBgmSound);
        this._currentBgm = null;
        this._currentBgmUrl = null;
        this._currentBgmSound = null;
    }

    fadeOutAll(duration = 1200) {
        this._bgmPlayToken++;
        this._fadeStop(this._currentSe, duration, () => { this._currentSe = null; });
        this._fadeStop(this._currentVoice, duration, () => {
            this._currentVoice = null;
            this._currentVoiceRes = null;
        });
        this._fadeStop(this._currentLogVoice, duration, () => { this._currentLogVoice = null; });
        const bgmInst = this._currentBgm;
        const bgmSound = this._currentBgmSound;
        this._fadeStop(bgmInst, duration, () => {
            if (typeof bgmSound?.stop === 'function') { try { bgmSound.stop(); } catch (_) {} }
            if (this._currentBgm === bgmInst) {
                this._currentBgm = null;
                this._currentBgmUrl = null;
                this._currentBgmSound = null;
            }
        });
    }

    destroy() { this.removeAll(); }

    // Play any preloaded sound by URL or key (used by MainController for UI taps).
    playSeUrl(urlOrKey) {
        // Try direct lookup, then any matching resource whose URL ends with the path
        let res = this._loader.resources[urlOrKey];
        if (!res) {
            for (const k in this._loader.resources) {
                const r = this._loader.resources[k];
                if (r && r.url === urlOrKey) { res = r; break; }
            }
        }
        if (!res) res = this._loader.resources[UI_TAP_SE_KEY];
        if (!res || !res.sound) return;
        try { res.sound.play({ loop: false }); } catch(_) {}
    }

    playLogVoice(urlOrKey) {
        if (!urlOrKey) return null;
        this.removeLogVoice();
        const res = this._findSoundResource(urlOrKey);
        if (!res || !res.sound) return null;
        try {
            const targetVol = this._getVolume(res.sound, 1) * this._voiceVolume;
            const played = res.sound.play({ loop: false, volume: targetVol });
            this._currentLogVoice = played;
            if (played && typeof played.then === 'function') {
                played.then(inst => {
                    if (this._currentLogVoice === played) this._currentLogVoice = inst;
                    if (inst) this._setVolume(inst, targetVol);
                }).catch(() => {});
            } else if (played) {
                this._setVolume(played, targetVol);
            }
            return played;
        } catch(_) { return null; }
    }

    _findSoundResource(urlOrKey) {
        let res = this._loader.resources[urlOrKey];
        if (res) return res;
        for (const k in this._loader.resources) {
            const r = this._loader.resources[k];
            if (r && r.url === urlOrKey) return r;
        }
        return null;
    }

    _stopBgmNow(inst, sound) {
        try { if (typeof gsap !== 'undefined' && inst) gsap.killTweensOf(inst); } catch (_) {}
        try { if (typeof TweenMax !== 'undefined' && inst) TweenMax.killTweensOf(inst); } catch (_) {}
        try { if (inst && typeof inst.stop === 'function') inst.stop(); } catch (_) {}
        try { if (sound && typeof sound.stop === 'function') sound.stop(); } catch (_) {}
    }

    _playBgm(url, fadeTime) {
        const res = this._loader.resources[url];
        if (url === this._currentBgmUrl && (this._currentBgm || this._currentBgmSound)) {
            const cur = this._currentBgm;
            const targetVolume = this._getVolume(res?.sound || this._currentBgmSound, 1) * this._bgmVolume;
            if (cur && typeof cur.then !== 'function') {
                try { if (typeof gsap !== 'undefined') gsap.killTweensOf(cur); } catch (_) {}
                try { if (typeof TweenMax !== 'undefined') TweenMax.killTweensOf(cur); } catch (_) {}
                this._setVolume(cur, targetVolume);
                if (cur.paused === true) this._resume(cur);
            }
            return;
        }
        const oldBgm = this._currentBgm;
        const oldSound = this._currentBgmSound;
        const crossFade = !!(oldBgm && typeof oldBgm.stop === 'function' && fadeTime);
        if (oldBgm || oldSound) {
            if (crossFade) {
                this._fadeStop(oldBgm, fadeTime, () => {
                    if (this._currentBgm === oldBgm) {
                        this._currentBgm = null;
                        this._currentBgmUrl = null;
                        this._currentBgmSound = null;
                    }
                });
            } else {
                this._stopBgmNow(oldBgm, oldSound);
            }
            this._currentBgm = null;
            this._currentBgmUrl = null;
            this._currentBgmSound = null;
        }

        if (!res || !res.sound) return;
        const token = ++this._bgmPlayToken;
        const targetVolume = this._getVolume(res.sound, 1) * this._bgmVolume;
        const applyInstance = (inst) => {
            if (!inst) return;
            if (this._bgmPlayToken !== token || this._currentBgmUrl !== url) {
                try { if (typeof inst.stop === 'function') inst.stop(); } catch (_) {}
                return;
            }
            this._currentBgm = inst;
            if (crossFade) {
                this._setVolume(inst, 0);
                this._fadeVolume(inst, targetVolume, fadeTime);
            } else {
                this._setVolume(inst, targetVolume);
            }
        };
        try {
            const played = res.sound.play({ loop: true, singleInstance: true, volume: crossFade ? 0 : targetVolume });
            this._currentBgm = played;
            this._currentBgmUrl = url;
            this._currentBgmSound = res.sound;
            if (played && typeof played.then === 'function') {
                played.then(applyInstance).catch(() => {});
            } else {
                applyInstance(played);
            }
        } catch(_) {}
    }

    _playSe(url) {
        this.removeSe();
        const res = this._loader.resources[url];
        if (!res || !res.sound) return;
        try {
            const targetVol = this._getVolume(res.sound, 1) * this._seVolume;
            const played = res.sound.play({ loop: false, volume: targetVol });
            this._currentSe = played;
            if (played && typeof played.then === 'function') {
                played.then(inst => {
                    if (this._currentSe === played) this._currentSe = inst;
                    if (inst) this._setVolume(inst, targetVol);
                }).catch(() => {});
            } else if (played) {
                this._setVolume(played, targetVol);
            }
        } catch(_) {}
    }

    // Returns the playing media instance, augmented with .duration (seconds).
    _playVoice(url, loop = false) {
        this.removeVoice();
        try {
            if (PIXI.sound?.context?.audioContext?.state === 'suspended') {
                PIXI.sound.context.audioContext.resume().catch(() => {});
            }
        } catch (_) {}
        const res = this._loader.resources[url];
        if (!res || !res.sound) return null;
        try {
            const targetVol = this._getVolume(res.sound, 1) * this._voiceVolume;
            const inst = res.sound.play({ loop, volume: targetVol });
            this._currentVoice    = inst;
            this._currentVoiceRes = res;
            if (inst && typeof inst.then === 'function') {
                inst.then(resolved => {
                    if (this._currentVoice === inst) this._currentVoice = resolved;
                    if (resolved) this._setVolume(resolved, targetVol);
                }).catch(() => {});
            } else if (inst) {
                this._setVolume(inst, targetVol);
            }
            // Expose .duration so AdvPlayer can compute lipAnimDuration
            if (inst && res.sound.duration) {
                inst.duration = res.sound.duration;
            }
            return inst;
        } catch(_) { return null; }
    }

    _fadeStop(inst, duration, clear) {
        if (!inst) {
            clear();
            return;
        }
        const finish = () => {
            try { inst.stop(); } catch(_) {}
            clear();
        };
        try {
            if (typeof gsap !== 'undefined') {
                gsap.to(inst, { volume: 0, duration: duration / 1000, onComplete: finish });
            } else if (typeof TweenMax !== 'undefined') {
                TweenMax.to(inst, duration / 1000, { volume: 0, onComplete: finish });
            } else {
                finish();
            }
        } catch (_) {
            finish();
        }
    }

    _isCommand(url) {
        return url === 'pause' || url === 'resume' || url === 'off' || url === 'fade_out';
    }

    _controlCommand(type, command, fadeTime) {
        const slot = this._slotFor(type);
        if (!slot) return null;
        const inst = this[slot.instance];
        switch (command) {
            case 'pause':
                if (inst) this._pause(inst);
                return inst || null;
            case 'resume':
                if (inst) this._resume(inst);
                return inst || null;
            case 'off':
                if (type === 'bgm') {
                    this._bgmPlayToken++;
                    this._stopBgmNow(inst, this._currentBgmSound);
                    this._currentBgmSound = null;
                } else if (inst && typeof inst.stop === 'function') {
                    try { inst.stop(); } catch(_) {}
                }
                this[slot.instance] = null;
                if (slot.extra) this[slot.extra] = null;
                if (slot.url) this[slot.url] = null;
                return null;
            case 'fade_out':
                if (type === 'bgm') this._bgmPlayToken++;
                this._fadeStop(inst, fadeTime || 4000, () => {
                    if (type === 'bgm') {
                        try { if (typeof this._currentBgmSound?.stop === 'function') this._currentBgmSound.stop(); } catch (_) {}
                        if (this._currentBgm === inst) this._currentBgmSound = null;
                    }
                    this[slot.instance] = null;
                    if (slot.extra) this[slot.extra] = null;
                    if (slot.url) this[slot.url] = null;
                });
                return inst || null;
        }
        return null;
    }

    _slotFor(type) {
        switch (type) {
            case 'bgm': return { instance: '_currentBgm', url: '_currentBgmUrl' };
            case 'se': return { instance: '_currentSe' };
            case 'voice': return { instance: '_currentVoice', extra: '_currentVoiceRes' };
            default: return null;
        }
    }

    _pause(inst) {
        try {
            if (typeof inst.pause === 'function') inst.pause();
            else inst.paused = true;
        } catch (_) {}
    }

    _resume(inst) {
        try {
            if (typeof inst.resume === 'function') inst.resume();
            else inst.paused = false;
        } catch (_) {}
    }

    _getVolume(obj, fallback = 1) {
        return obj && typeof obj.volume === 'number' ? obj.volume : fallback;
    }

    _setVolume(obj, volume) {
        try {
            if (obj && typeof obj.volume === 'number') obj.volume = volume;
        } catch (_) {}
    }

    _fadeVolume(inst, volume, duration) {
        try {
            if (typeof gsap !== 'undefined') {
                gsap.to(inst, { volume, duration: duration / 1000 });
            } else if (typeof TweenMax !== 'undefined') {
                TweenMax.to(inst, duration / 1000, { volume });
            } else {
                this._setVolume(inst, volume);
            }
        } catch (_) {
            this._setVolume(inst, volume);
        }
    }
}
