//! The refresh token, in Windows Credential Manager (a generic credential for this user on this
//! PC), so a session outlives the app without its token sitting in a file. Each build keeps its
//! own, at a target named for its identifier (`crate::variant::credential_target`).

use windows::Win32::Foundation::ERROR_NOT_FOUND;
use windows::Win32::Security::Credentials::{
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW,
    CredWriteW,
};
use windows::core::{HSTRING, PWSTR};

pub fn save(target: &str, secret: &str) -> Result<(), String> {
    let target = HSTRING::from(target);
    let mut blob = secret.as_bytes().to_vec();
    let credential = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(target.as_ptr().cast_mut()),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // SAFETY: every pointer in `credential` outlives the call, which copies what it points to.
    unsafe { CredWriteW(&credential, 0) }.map_err(|e| format!("couldn't save the session: {e}"))
}

pub fn load(target: &str) -> Result<Option<String>, String> {
    let target = HSTRING::from(target);
    let mut credential: *mut CREDENTIALW = std::ptr::null_mut();
    // SAFETY: on success `credential` points to a CREDENTIALW that's ours until CredFree.
    match unsafe { CredReadW(&target, CRED_TYPE_GENERIC, None, &mut credential) } {
        Ok(()) => {
            let secret = unsafe {
                let c = &*credential;
                let bytes = if c.CredentialBlob.is_null() {
                    &[][..]
                } else {
                    std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize)
                };
                let secret = String::from_utf8(bytes.to_vec());
                CredFree(credential.cast());
                secret
            };
            secret
                .map(Some)
                .map_err(|_| "the saved session isn't text".to_owned())
        }
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(None),
        Err(e) => Err(format!("couldn't read the saved session: {e}")),
    }
}

pub fn delete(target: &str) -> Result<(), String> {
    let target = HSTRING::from(target);
    // SAFETY: only reads `target`.
    match unsafe { CredDeleteW(&target, CRED_TYPE_GENERIC, None) } {
        Ok(()) => Ok(()),
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(()),
        Err(e) => Err(format!("couldn't forget the session: {e}")),
    }
}
