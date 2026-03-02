// script.js

const AudioContext = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;
let masterGain = null;
let delayNode = null;
let feedbackGain = null;
let distortionNode = null;
let reverbNode = null;
let chorusNode = null;
let chorusLFO = null;
let chorusLFO_gain = null;

let isAudioInitialized = false;

// Audio parameters
let volume = 0.7;
let useDelay = false;
let useDistortion = false;
let useReverb = false;
let useChorus = false;

// Recording
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let destNode = null;

// Init Web Audio
async function initAudio() {
    if (audioCtx) return synthInput; // Already initialized

    audioCtx = new AudioContext();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = volume;

    // Set up effects
    setupEffects();

    // Set up recording destination
    destNode = audioCtx.createMediaStreamDestination();
    masterGain.connect(destNode); // Connect to recorder
    masterGain.connect(audioCtx.destination); // Connect to speakers

    // Default routing
    const preMaster = audioCtx.createGain();
    preMaster.connect(masterGain);

    updateEffectsChain(preMaster);

    isAudioInitialized = true;
    document.getElementById('audio-overlay').classList.add('hidden');

    return preMaster; // Entry point for string synths
}

let synthInput = null;

async function setupEffects() {
    // Delay
    delayNode = audioCtx.createDelay(1.0);
    delayNode.delayTime.value = 0.3;
    feedbackGain = audioCtx.createGain();
    feedbackGain.gain.value = 0.4;

    // Distortion (Overdrive)
    distortionNode = audioCtx.createWaveShaper();
    distortionNode.curve = makeDistortionCurve(400);
    distortionNode.oversample = '4x';

    // Chorus
    chorusNode = audioCtx.createDelay();
    chorusNode.delayTime.value = 0.03; // Base delay 30ms
    chorusLFO = audioCtx.createOscillator();
    chorusLFO.type = 'sine';
    chorusLFO.frequency.value = 1.5; // LFO speed
    chorusLFO_gain = audioCtx.createGain();
    chorusLFO_gain.gain.value = 0.005; // LFO depth
    chorusLFO.connect(chorusLFO_gain);
    chorusLFO_gain.connect(chorusNode.delayTime);
    chorusLFO.start();

    // Reverb Impulse Response (synthetic fallback if fetch fails)
    reverbNode = audioCtx.createConvolver();
    // Create a synthetic impulse response for reverb
    const length = audioCtx.sampleRate * 2; // 2 seconds
    const impulse = audioCtx.createBuffer(2, length, audioCtx.sampleRate);
    for (let c = 0; c < 2; c++) {
        const channelData = impulse.getChannelData(c);
        for (let i = 0; i < length; i++) {
            channelData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 4); // Exponential decay
        }
    }
    reverbNode.buffer = impulse;
}

function updateEffectsChain(entryNode) {
    if (!audioCtx) return;

    entryNode.disconnect();
    distortionNode.disconnect();
    delayNode.disconnect();
    feedbackGain.disconnect();
    chorusNode.disconnect();
    reverbNode.disconnect();

    let currentNode = entryNode;

    // Series effects chain:
    if (useDistortion) {
        currentNode.connect(distortionNode);
        currentNode = distortionNode;
    }

    if (useChorus) {
        // Send to chorus and dry signal
        const dryNode = audioCtx.createGain();
        currentNode.connect(dryNode);
        currentNode.connect(chorusNode);
        chorusNode.connect(dryNode); // Mix they wet/dry
        currentNode = dryNode;
    }

    // Connect current chain to master
    currentNode.connect(masterGain);

    // Parallel effects (Sends)
    if (useDelay) {
        currentNode.connect(delayNode);
        delayNode.connect(feedbackGain);
        feedbackGain.connect(delayNode);
        delayNode.connect(masterGain);
    }

    if (useReverb) {
        currentNode.connect(reverbNode);
        reverbNode.connect(masterGain);
    }
}

function makeDistortionCurve(amount) {
    let k = Math.min(amount, 1000), // Cap
        n_samples = 44100,
        curve = new Float32Array(n_samples),
        deg = Math.PI / 180,
        i = 0,
        x;
    for (; i < n_samples; ++i) {
        x = i * 2 / n_samples - 1;
        curve[i] = (3 + k) * x * 20 * deg / (Math.PI + k * Math.abs(x));
    }
    return curve;
}

function pluckString(frequency) {
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    const filter = audioCtx.createBiquadFilter();

    if (frequency < 100) {
        osc.type = 'sawtooth';
    } else if (frequency < 200) {
        osc.type = 'square';
    } else {
        osc.type = 'triangle';
    }

    osc.frequency.setValueAtTime(frequency, audioCtx.currentTime); // Prevent clicking by using setup time

    // Envelope
    gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
    gainNode.gain.linearRampToValueAtTime(1, audioCtx.currentTime + 0.015); // slightly slower attack for realism

    const decayFactor = mapValue(frequency, 70, 400, 4, 1.5);
    gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + decayFactor);

    // Body resonance simulation filter
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(frequency * 6, 20000), audioCtx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.8, audioCtx.currentTime + decayFactor);

    osc.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(synthInput);

    osc.start(audioCtx.currentTime);
    osc.stop(audioCtx.currentTime + decayFactor);
}

function mapValue(value, inMin, inMax, outMin, outMax) {
    return (value - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}


// --- Chord Dictionary & Tuning Logic ---
const tunings = {
    standard: [329.63, 246.94, 196.00, 146.83, 110.00, 82.41], // E4, B3, G3, D3, A2, E2
    C: [329.63, 261.63, 196.00, 130.81, 130.81, 65.41],  // E4, C4, G3, C3, C3, C2 (Strumming C major open)
    G: [392.00, 246.94, 196.00, 146.83, 98.00, 98.00],   // G4, B3, G3, D3, G2, G2
    D: [293.66, 220.00, 146.83, 146.83, 73.42, 73.42], // D4, A3, D3, D3, D2, D2
    A: [329.63, 277.18, 220.00, 164.81, 110.00, 110.00], // E4, C#4, A3, E3, A2, A2
    E: [329.63, 246.94, 207.65, 164.81, 123.47, 82.41],  // E4, B3, G#3, E3, B2, E2
    Am: [329.63, 261.63, 220.00, 164.81, 110.00, 110.00], // E4, C4, A3, E3, A2, A2
    Em: [329.63, 246.94, 196.00, 164.81, 123.47, 82.41]   // E4, B3, G3, E3, B2, E2
};

const labels = {
    standard: ['E', 'B', 'G', 'D', 'A', 'E'],
    C: ['E', 'C', 'G', 'C', 'C', 'C'],
    G: ['G', 'B', 'G', 'D', 'G', 'G'],
    D: ['D', 'A', 'D', 'D', 'D', 'D'],
    A: ['E', 'C#', 'A', 'E', 'A', 'A'],
    E: ['E', 'B', 'G#', 'E', 'B', 'E'],
    Am: ['E', 'C', 'A', 'E', 'A', 'A'],
    Em: ['E', 'B', 'G', 'E', 'B', 'E']
};

let currentTuningKey = 'standard';


// --- Interaction Logic ---

document.addEventListener('DOMContentLoaded', () => {
    const startBtn = document.getElementById('start-audio-btn');
    const strings = document.querySelectorAll('.string-wrapper');

    // Controls
    const volumeSlider = document.getElementById('volume-slider');
    const distortionToggle = document.getElementById('distortion-toggle');
    const distortionAmount = document.getElementById('distortion-amount');
    const delayToggle = document.getElementById('delay-toggle');
    const delayTime = document.getElementById('delay-time');
    const chorusToggle = document.getElementById('chorus-toggle');
    const chorusDepth = document.getElementById('chorus-depth');
    const reverbToggle = document.getElementById('reverb-toggle');
    const chordSelect = document.getElementById('chord-select');

    // Recording
    const recordBtn = document.getElementById('record-btn');
    const downloadBtn = document.getElementById('download-btn');

    startBtn.addEventListener('click', async () => {
        synthInput = await initAudio();
    });

    // Parameter Listeners
    volumeSlider.addEventListener('input', (e) => {
        volume = parseFloat(e.target.value);
        if (masterGain) masterGain.gain.setTargetAtTime(volume, audioCtx.currentTime, 0.05);
    });

    distortionToggle.addEventListener('change', (e) => {
        useDistortion = e.target.checked;
        if (synthInput) updateEffectsChain(synthInput);
    });
    distortionAmount.addEventListener('input', (e) => {
        if (distortionNode) distortionNode.curve = makeDistortionCurve(parseFloat(e.target.value));
    });

    delayToggle.addEventListener('change', (e) => {
        useDelay = e.target.checked;
        if (synthInput) updateEffectsChain(synthInput);
    });
    delayTime.addEventListener('input', (e) => {
        if (delayNode) delayNode.delayTime.value = parseFloat(e.target.value);
    });

    chorusToggle.addEventListener('change', (e) => {
        useChorus = e.target.checked;
        if (synthInput) updateEffectsChain(synthInput);
    });
    chorusDepth.addEventListener('input', (e) => {
        if (chorusLFO_gain) chorusLFO_gain.gain.value = parseFloat(e.target.value);
    });

    reverbToggle.addEventListener('change', (e) => {
        useReverb = e.target.checked;
        if (synthInput) updateEffectsChain(synthInput);
    });

    // Chord Selection
    chordSelect.addEventListener('change', (e) => {
        currentTuningKey = e.target.value;
        const noteLabels = labels[currentTuningKey];

        strings.forEach((stringWrap) => {
            const idx = parseInt(stringWrap.dataset.stringIdx);
            const labelEl = stringWrap.querySelector('.string-label');
            labelEl.textContent = noteLabels[idx];

            // Visual plucking flair on tuning change
            labelEl.style.color = 'var(--accent)';
            setTimeout(() => { labelEl.style.color = ''; }, 300);
        });
    });

    // Recording Logic
    recordBtn.addEventListener('click', () => {
        if (!isAudioInitialized) return alert("Please enable audio first!");

        if (!isRecording) {
            // Start recording
            audioChunks = [];
            mediaRecorder = new MediaRecorder(destNode.stream);

            mediaRecorder.ondataavailable = e => {
                if (e.data.size > 0) audioChunks.push(e.data);
            };

            mediaRecorder.onstop = () => {
                const blob = new Blob(audioChunks, { 'type': 'audio/webm; codecs=opus' });
                const audioURL = URL.createObjectURL(blob);
                downloadBtn.href = audioURL;
                downloadBtn.classList.remove('hidden');
            };

            mediaRecorder.start();
            isRecording = true;
            recordBtn.classList.add('recording');
            recordBtn.innerHTML = "<i class='bx bx-stop-circle'></i> Stop Recording";
            downloadBtn.classList.add('hidden');
        } else {
            // Stop recording
            mediaRecorder.stop();
            isRecording = false;
            recordBtn.classList.remove('recording');
            recordBtn.innerHTML = "<i class='bx bx-radio-circle-marked'></i> Record";
        }
    });

    // String interactions
    strings.forEach((stringWrap) => {
        const stringEl = stringWrap.querySelector('.string');
        const idx = parseInt(stringWrap.dataset.stringIdx);

        stringWrap.addEventListener('mouseenter', (e) => {
            if (e.buttons > 0) return;
            playString(stringWrap, stringEl, idx);
        });

        stringWrap.addEventListener('mousedown', () => {
            playString(stringWrap, stringEl, idx);
        });

        stringWrap.addEventListener('touchstart', (e) => {
            e.preventDefault();
            playString(stringWrap, stringEl, idx);
        });
    });

    async function playString(wrapperElement, stringElement, stringIdx) {
        if (!isAudioInitialized) {
            // Can't autoplay on hover effectively if blocked by browser, needs click overlay
            return;
        }

        const frequency = tunings[currentTuningKey][stringIdx];

        pluckString(frequency);

        // Visuals
        wrapperElement.classList.remove('playing');
        void wrapperElement.offsetWidth;
        wrapperElement.classList.add('playing');

        const amplitude = mapValue(frequency, 65, 400, 5, 1.5);
        const duration = 1 / frequency * 15;

        stringElement.style.setProperty('--amplitude', `${amplitude}px`);
        stringElement.style.setProperty('--duration', `${duration}s`);

        stringElement.classList.remove('vibrating');
        void stringElement.offsetWidth;
        stringElement.classList.add('vibrating');

        setTimeout(() => {
            stringElement.classList.remove('vibrating');
            wrapperElement.classList.remove('playing');
        }, mapValue(frequency, 65, 400, 2000, 800));
    }
});
