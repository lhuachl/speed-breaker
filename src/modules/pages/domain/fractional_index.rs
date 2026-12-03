//! Índice fraccionario: claves de texto que se ordenan lexicográficamente y
//! siempre admiten otra clave entre dos cualesquiera.
//!
//! Port del algoritmo `fractional-indexing` de David Greenspan (el que usan
//! Figma y Notion), en base 62 con los dígitos `0-9A-Za-z`, que en ASCII ya
//! están en orden. Una clave tiene dos partes:
//!
//! - **Parte entera** de longitud variable. Su primer carácter indica cuántos
//!   dígitos tiene: `a` = 1 dígito, `b` = 2... `z` = 26 (positivos), y `Z` = 1,
//!   `Y` = 2... `A` = 26 (negativos, menores en ASCII). Añadir al final o al
//!   principio solo incrementa o decrementa el entero, así la clave crece de
//!   forma logarítmica: `a0`, `a1`... `az`, `b00`... (3.844 claves con 3 caracteres).
//! - **Parte fraccionaria** opcional, que nunca termina en `0`. Insertar entre
//!   dos claves con el mismo entero calcula el punto medio dígito a dígito.
//!
//! PostgreSQL compara estas claves con `COLLATE "C"` (byte a byte), igual que
//! `str::cmp` en Rust.

use crate::shared::errors::AppError;

/// Dígitos en base 62, en orden ASCII.
pub const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/// Longitud máxima de una clave (coincide con el CHECK de `blocks.position`).
pub const MAX_KEY_LEN: usize = 1024;
/// Primera clave de una lista vacía.
pub const FIRST_KEY: &str = "a0";

const BASE: usize = DIGITS.len();
const ZERO: u8 = DIGITS[0];
const MAX_DIGIT: u8 = DIGITS[BASE - 1];
/// El entero más pequeño (`A` seguido de 26 ceros) no es una clave válida: no
/// dejaría sitio por debajo.
const SMALLEST_INTEGER: &[u8; 27] = b"A00000000000000000000000000";

fn digit_value(byte: u8) -> Option<usize> {
    match byte {
        b'0'..=b'9' => Some(usize::from(byte - b'0')),
        b'A'..=b'Z' => Some(usize::from(byte - b'A') + 10),
        b'a'..=b'z' => Some(usize::from(byte - b'a') + 36),
        _ => None,
    }
}

fn value(byte: u8) -> usize {
    digit_value(byte).unwrap_or(0)
}

fn invalid(reason: &str) -> AppError {
    AppError::invalid_field("position", reason)
}

/// Longitud de la parte entera (cabecera incluida) según su primer carácter.
fn integer_length(head: u8) -> Option<usize> {
    match head {
        b'a'..=b'z' => Some(usize::from(head - b'a') + 2),
        b'A'..=b'Z' => Some(usize::from(b'Z' - head) + 2),
        _ => None,
    }
}

fn integer_part(key: &[u8]) -> Option<&[u8]> {
    let len = integer_length(*key.first()?)?;
    (len <= key.len()).then(|| &key[..len])
}

/// `true` si `key` es una clave válida: dígitos base 62, parte entera completa,
/// parte fraccionaria sin `0` final y como mucho [`MAX_KEY_LEN`] caracteres.
pub fn is_valid_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    if bytes.len() > MAX_KEY_LEN
        || !bytes.iter().all(|&b| digit_value(b).is_some())
        || bytes == SMALLEST_INTEGER
    {
        return false;
    }
    match integer_part(bytes) {
        Some(integer) => bytes[integer.len()..].last() != Some(&ZERO),
        None => false,
    }
}

/// Clave estrictamente entre `before` y `after`. `None` significa "sin límite"
/// por ese lado: `(None, None)` da la primera clave de una lista vacía.
///
/// Falla con `VALIDATION_FAILED` si una clave no es válida, si `before >= after`
/// o si la clave resultante superaría [`MAX_KEY_LEN`].
pub fn key_between(before: Option<&str>, after: Option<&str>) -> Result<String, AppError> {
    for key in [before, after].into_iter().flatten() {
        if !is_valid_key(key) {
            return Err(invalid("malformed fractional index key"));
        }
    }
    if let (Some(a), Some(b)) = (before, after)
        && a >= b
    {
        return Err(invalid("keys must be strictly ordered"));
    }
    let no_room = || invalid("no room left at this position; reorder the siblings");
    let key = generate(before.map(str::as_bytes), after.map(str::as_bytes)).ok_or_else(no_room)?;
    if key.len() > MAX_KEY_LEN {
        return Err(no_room());
    }
    // Las claves generadas solo contienen dígitos ASCII.
    String::from_utf8(key).map_err(AppError::internal)
}

/// Precondición: claves válidas y `a < b`. `None` si se agotó el espacio de enteros.
fn generate(a: Option<&[u8]>, b: Option<&[u8]>) -> Option<Vec<u8>> {
    match (a, b) {
        (None, None) => Some(FIRST_KEY.as_bytes().to_vec()),
        (None, Some(b)) => {
            let ib = integer_part(b)?;
            let fb = &b[ib.len()..];
            if ib == SMALLEST_INTEGER {
                Some(concat(ib, &midpoint(b"", Some(fb))))
            } else if ib.len() < b.len() {
                // `b` tiene parte fraccionaria: su entero solo ya es menor.
                Some(ib.to_vec())
            } else {
                // El entero mínimo no es una clave válida: se le añade una fracción.
                decrement_integer(ib).map(|key| {
                    if key == SMALLEST_INTEGER {
                        concat(&key, &midpoint(b"", None))
                    } else {
                        key
                    }
                })
            }
        }
        (Some(a), None) => {
            let ia = integer_part(a)?;
            let fa = &a[ia.len()..];
            increment_integer(ia).or_else(|| Some(concat(ia, &midpoint(fa, None))))
        }
        (Some(a), Some(b)) => {
            let ia = integer_part(a)?;
            let fa = &a[ia.len()..];
            let ib = integer_part(b)?;
            let fb = &b[ib.len()..];
            if ia == ib {
                return Some(concat(ia, &midpoint(fa, Some(fb))));
            }
            let next = increment_integer(ia)?;
            if next.as_slice() < b {
                Some(next)
            } else {
                Some(concat(ia, &midpoint(fa, None)))
            }
        }
    }
}

fn concat(head: &[u8], tail: &[u8]) -> Vec<u8> {
    let mut key = head.to_vec();
    key.extend_from_slice(tail);
    key
}

/// Entero siguiente, o `None` si ya es el mayor (`z` + 26 `z`).
fn increment_integer(x: &[u8]) -> Option<Vec<u8>> {
    let head = x[0];
    let mut digits = x[1..].to_vec();
    let mut carry = true;
    for digit in digits.iter_mut().rev() {
        let next = value(*digit) + 1;
        if next == BASE {
            *digit = ZERO;
        } else {
            *digit = DIGITS[next];
            carry = false;
            break;
        }
    }
    if !carry {
        return Some(concat(&[head], &digits));
    }
    match head {
        b'Z' => Some(vec![b'a', ZERO]),
        b'z' => None,
        _ => {
            let new_head = head + 1;
            if new_head > b'a' {
                digits.push(ZERO);
            } else {
                digits.pop();
            }
            Some(concat(&[new_head], &digits))
        }
    }
}

/// Entero anterior, o `None` si ya es el menor (`A` + 26 `0`).
fn decrement_integer(x: &[u8]) -> Option<Vec<u8>> {
    let head = x[0];
    let mut digits = x[1..].to_vec();
    let mut borrow = true;
    for digit in digits.iter_mut().rev() {
        let current = value(*digit);
        if current == 0 {
            *digit = MAX_DIGIT;
        } else {
            *digit = DIGITS[current - 1];
            borrow = false;
            break;
        }
    }
    if !borrow {
        return Some(concat(&[head], &digits));
    }
    match head {
        b'a' => Some(vec![b'Z', MAX_DIGIT]),
        b'A' => None,
        _ => {
            let new_head = head - 1;
            if new_head < b'Z' {
                digits.push(MAX_DIGIT);
            } else {
                digits.pop();
            }
            Some(concat(&[new_head], &digits))
        }
    }
}

/// Punto medio entre dos partes fraccionarias: `a` (vacía vale 0) y `b`
/// (`None` vale 1). Precondición: `a < b` y ninguna termina en `0`.
fn midpoint(a: &[u8], b: Option<&[u8]>) -> Vec<u8> {
    if let Some(b) = b {
        // Prefijo común, rellenando `a` con ceros por la derecha.
        let mut n = 0;
        while n < b.len() && a.get(n).copied().unwrap_or(ZERO) == b[n] {
            n += 1;
        }
        if n > 0 {
            let rest_a = a.get(n..).unwrap_or(&[]);
            return concat(&b[..n], &midpoint(rest_a, Some(&b[n..])));
        }
    }
    let digit_a = a.first().map_or(0, |&d| value(d));
    let digit_b = b.and_then(|b| b.first()).map_or(BASE, |&d| value(d));
    if digit_b - digit_a > 1 {
        vec![DIGITS[(digit_a + digit_b).div_ceil(2)]]
    } else {
        match b {
            // Dígitos consecutivos y `b` más larga: su primer dígito ya queda en medio.
            Some(b) if b.len() > 1 => b[..1].to_vec(),
            _ => concat(
                &[DIGITS[digit_a]],
                &midpoint(a.get(1..).unwrap_or(&[]), None),
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Generador pseudoaleatorio determinista (xorshift64*) para pruebas de
    /// propiedades sin dependencias externas.
    struct Rng(u64);

    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 >> 12;
            self.0 ^= self.0 << 25;
            self.0 ^= self.0 >> 27;
            self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
        }

        fn below(&mut self, n: usize) -> usize {
            (self.next() % n as u64) as usize
        }
    }

    fn between(a: Option<&str>, b: Option<&str>) -> String {
        let key = key_between(a, b).unwrap_or_else(|e| panic!("{a:?}..{b:?}: {e:?}"));
        assert!(is_valid_key(&key), "{key:?} is not a valid key");
        if let Some(a) = a {
            assert!(a < key.as_str(), "{a:?} < {key:?} failed");
        }
        if let Some(b) = b {
            assert!(key.as_str() < b, "{key:?} < {b:?} failed");
        }
        key
    }

    /// Clave válida aleatoria: entero cerca de cero (lo habitual) y fracción opcional.
    fn random_key(rng: &mut Rng) -> String {
        let heads = b"XYZabc";
        let head = heads[rng.below(heads.len())];
        let mut key = vec![head];
        for _ in 1..integer_length(head).unwrap() {
            key.push(DIGITS[rng.below(BASE)]);
        }
        for _ in 0..rng.below(5) {
            key.push(DIGITS[rng.below(BASE)]);
        }
        if key.len() > integer_length(head).unwrap() && key.last() == Some(&ZERO) {
            *key.last_mut().unwrap() = DIGITS[1 + rng.below(BASE - 1)];
        }
        String::from_utf8(key).unwrap()
    }

    #[test]
    fn known_keys() {
        assert_eq!(between(None, None), "a0");
        assert_eq!(between(Some("a0"), None), "a1");
        assert_eq!(between(Some("az"), None), "b00");
        assert_eq!(between(None, Some("a0")), "Zz");
        assert_eq!(between(None, Some("b00")), "az");
        assert_eq!(between(Some("a0"), Some("a1")), "a0V");
        assert_eq!(between(Some("a0V"), Some("a1")), "a0l");
        assert_eq!(between(Some("Zz"), Some("a0")), "ZzV");
        assert_eq!(between(Some("a0"), Some("a0V")), "a0G");
        assert_eq!(
            between(Some("zzzzzzzzzzzzzzzzzzzzzzzzzzz"), None),
            "zzzzzzzzzzzzzzzzzzzzzzzzzzzV"
        );
        let smallest = std::str::from_utf8(SMALLEST_INTEGER).unwrap();
        let above_smallest = format!("{}1", &smallest[..26]);
        assert_eq!(between(None, Some(&above_smallest)), format!("{smallest}V"));
        assert_eq!(
            between(None, Some(&format!("{smallest}V"))),
            format!("{smallest}G")
        );
    }

    #[test]
    fn rejects_bad_input() {
        for bad in [
            "",
            "a",
            "b0",
            "a00",
            "a0-",
            "ñ",
            "0a",
            "A00000000000000000000000000",
        ] {
            assert!(!is_valid_key(bad), "{bad:?}");
            assert!(key_between(Some(bad), None).is_err(), "{bad:?}");
        }
        assert!(key_between(Some("a1"), Some("a0")).is_err());
        assert!(key_between(Some("a1"), Some("a1")).is_err());
        assert!(key_between(Some(&format!("a0{}", "1".repeat(MAX_KEY_LEN))), None).is_err());
    }

    #[test]
    fn appending_and_prepending_grow_logarithmically() {
        let mut keys = vec![between(None, None)];
        for _ in 0..5_000 {
            let last = keys.last().unwrap().clone();
            keys.push(between(Some(&last), None));
        }
        assert!(keys.windows(2).all(|w| w[0] < w[1]));
        assert!(
            keys.iter().all(|k| k.len() <= 4),
            "{}",
            keys.last().unwrap()
        );

        let mut keys = vec![between(None, None)];
        for _ in 0..5_000 {
            let first = keys[0].clone();
            keys.insert(0, between(None, Some(&first)));
        }
        assert!(keys.windows(2).all(|w| w[0] < w[1]));
        assert!(keys.iter().all(|k| k.len() <= 4), "{}", keys[0]);
    }

    #[test]
    fn repeated_bisection_always_finds_room() {
        // Siempre insertando pegado a un extremo: el peor caso para la fracción.
        let (mut low, high) = ("a0".to_owned(), "a1".to_owned());
        for _ in 0..500 {
            low = between(Some(&low), Some(&high));
        }
        let (low, mut high) = ("a0".to_owned(), "a1".to_owned());
        for _ in 0..500 {
            high = between(Some(&low), Some(&high));
        }
    }

    #[test]
    fn property_any_two_keys_admit_a_key_strictly_between() {
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        for _ in 0..50_000 {
            let mut x = random_key(&mut rng);
            let mut y = random_key(&mut rng);
            while x == y {
                y = random_key(&mut rng);
            }
            if x > y {
                std::mem::swap(&mut x, &mut y);
            }
            between(Some(&x), Some(&y));
            between(Some(&x), None);
            between(None, Some(&y));
        }
    }

    #[test]
    fn property_random_insertions_keep_a_sorted_list() {
        let mut rng = Rng(42);
        let mut keys: Vec<String> = Vec::new();
        for _ in 0..5_000 {
            let slot = rng.below(keys.len() + 1);
            let before = slot.checked_sub(1).map(|i| keys[i].as_str());
            let after = keys.get(slot).map(String::as_str);
            let key = between(before, after);
            keys.insert(slot, key);
        }
        assert!(keys.windows(2).all(|w| w[0] < w[1]));
    }
}
