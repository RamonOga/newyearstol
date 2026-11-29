import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { initTelegram } from './lib/telegram';

const target = document.getElementById('app');
if (!target) {
  throw new Error('Не найден #app в index.html');
}

// До монтирования: ready()/expand() и захват initData, который дальше уйдёт
// заголовком в каждом запросе к API.
initTelegram();

const app = mount(App, { target });

export default app;
