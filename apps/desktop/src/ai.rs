//! The model server on this PC only answers web pages it knows, and the app's own address is not
//! one of them; asking from here needs no change to its settings.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::async_runtime::JoinHandle;
use tauri::State;

#[derive(Default)]
pub struct Running(Mutex<HashMap<u32, JoinHandle<()>>>);

fn is_loopback(url: &reqwest::Url) -> bool {
    url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

#[tauri::command]
pub async fn ai_request(running: State<'_, Running>, id: u32, url: String, body: Option<String>) -> Result<(u16, String), String> {
    let url = reqwest::Url::parse(&url).map_err(|e| e.to_string())?;
    if !is_loopback(&url) {
        return Err("only this PC".into());
    }
    let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().map_err(|e| e.to_string())?;
    let request = match body {
        Some(body) => client.post(url).header("Content-Type", "application/json").body(body),
        None => client.get(url),
    };
    let (send, mut receive) = tauri::async_runtime::channel(1);
    let task = tauri::async_runtime::spawn(async move {
        let answer = async {
            let response = request.send().await?;
            Ok::<_, reqwest::Error>((response.status().as_u16(), response.text().await?))
        };
        let _ = send.send(answer.await.map_err(|e| e.to_string())).await;
    });
    running.0.lock().unwrap().insert(id, task);
    let answer = receive.recv().await.unwrap_or_else(|| Err("cancelled".into()));
    running.0.lock().unwrap().remove(&id);
    answer
}

/// Closes the connection, which makes the model server stop working on the answer.
#[tauri::command]
pub fn ai_cancel(running: State<'_, Running>, id: u32) {
    if let Some(task) = running.0.lock().unwrap().remove(&id) {
        task.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::is_loopback;

    #[test]
    fn only_this_pc() {
        let ok = |s: &str| is_loopback(&reqwest::Url::parse(s).unwrap());
        assert!(ok("http://localhost:11434/api/tags") && ok("http://127.0.0.1:1/") && ok("http://[::1]:1/"));
        assert!(!ok("http://localhost.example.com/") && !ok("http://localhost@example.com/") && !ok("http://192.168.0.2/") && !ok("https://localhost/"));
    }
}
