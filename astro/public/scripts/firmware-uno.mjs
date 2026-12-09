export function compile(source) {
    const clean = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const code = clean.match(/^\s*void\s+setup\s*\(\s*\)\s*\{([^{}]*)\}\s*void\s+loop\s*\(\s*\)\s*\{([^{}]*)\}\s*$/);
    if (!code) throw Error('請保留 void setup() 和 void loop()，每個區塊只放支援的指令。');
    const statements = (body) => {
        const items = body.trim().split(';');
        if (items.pop().trim()) throw Error('每個指令結尾都需要分號。');
        return items.map((item) => item.trim()).filter(Boolean);
    };
    const pin = (value) => {
        const n = Number(value);
        if (n < 0 || n > 13) throw Error('Arduino Uno 數位接腳範圍是 D0 到 D13。');
        return n;
    };
    const modes = new Map();
    for (const line of statements(code[1])) {
        const match = line.match(/^pinMode\s*\(\s*(\d+)\s*,\s*(OUTPUT|INPUT_PULLUP)\s*\)$/);
        if (!match) throw Error('setup() 只支援 pinMode(pin, OUTPUT 或 INPUT_PULLUP)。');
        modes.set(pin(match[1]), match[2]);
    }
    const steps = statements(code[2]).map((line) => {
        const delay = line.match(/^delay\s*\(\s*(\d+)\s*\)$/);
        if (delay) return { wait: Math.min(2147483647, Math.max(1, Number(delay[1]))) };
        const write = line.match(/^digitalWrite\s*\(\s*(\d+)\s*,\s*(?:(HIGH|LOW)|(!?)\s*digitalRead\s*\(\s*(\d+)\s*\))\s*\)$/);
        if (!write) throw Error('loop() 只支援 delay() 和 digitalWrite()，寫入值可用 HIGH、LOW 或（反相）digitalRead()。');
        const target = pin(write[1]);
        if (modes.get(target) !== 'OUTPUT') throw Error('請先將 D' + target + ' 設為 OUTPUT。');
        if (write[2]) return { target, value: write[2] === 'HIGH' };
        const input = pin(write[4]);
        if (modes.get(input) !== 'INPUT_PULLUP') throw Error('請先將 D' + input + ' 設為 INPUT_PULLUP。');
        return { target, input, invert: Boolean(write[3]) };
    });
    if (!steps.length) throw Error('loop() 至少需要一個指令。');
    return steps;
}

if (typeof document !== 'undefined') {
    const root = document.querySelector('[data-uno-lab]');
    if (root) {
        const get = (name) => root.querySelector('#uno-' + name);
        const code = get('code');
        const ledPin = get('led-pin');
        const buttonPin = get('button-pin');
        const button = get('input');
        const led = get('led');
        const status = get('status');
        const run = get('run');
        const stop = get('stop');
        const outputs = new Map();
        let pressed = false;
        let timer;
        const render = () => {
            const on = Boolean(outputs.get(Number(ledPin.value)));
            led.toggleAttribute('data-on', on);
            led.textContent = on ? 'LED 亮起' : 'LED 熄滅';
        };
        const halt = () => {
            clearTimeout(timer);
            outputs.clear();
            run.disabled = false;
            stop.disabled = true;
            render();
        };
        button.addEventListener('click', () => {
            pressed = !pressed;
            button.setAttribute('aria-pressed', String(pressed));
            button.textContent = pressed ? '放開虛擬按鈕' : '按下虛擬按鈕';
        });
        ledPin.addEventListener('change', render);
        stop.addEventListener('click', () => {
            halt();
            status.textContent = '已停止';
        });
        run.addEventListener('click', () => {
            halt();
            let steps;
            try {
                steps = compile(code.value);
            } catch (error) {
                status.textContent = error.message;
                return;
            }
            run.disabled = true;
            stop.disabled = false;
            status.textContent = '執行中';
            let index = 0;
            const tick = () => {
                for (let count = 0; count < steps.length; count++) {
                    const step = steps[index];
                    index = (index + 1) % steps.length;
                    if (step.wait) {
                        render();
                        timer = setTimeout(tick, step.wait);
                        return;
                    }
                    const high = !pressed || step.input !== Number(buttonPin.value);
                    outputs.set(step.target, step.value ?? (step.invert ? !high : high));
                }
                render();
                timer = setTimeout(tick, 16);
            };
            tick();
        });
    }
}
