# Lataamon käyttöönotto

Kun avaat Lataamon ensimmäistä kertaa, näet ohjatun käyttöönoton. Voit tutustua sovellukseen valitsemalla **Avaa demo**. Demo käyttää simuloitua laturia. Palaa myöhemmin kohtaan **Asetukset → Ohjattu käyttöönotto**.

<p>
  <img src="kayttoonotto.png" width="270" alt="Ohjatun käyttöönoton ensimmäinen vaihe erillisessä asennuksessa">
  <img src="asetukset.png" width="270" alt="Asetusten haku ja osiot demotilassa">
</p>

## Viisi perusvaihetta

1. **Tervetuloa**. Valitse kieli ja latauspaikan aikavyöhyke. Suomessa se on `Europe/Helsinki`. Jos käytät Home Assistantin laturia tai antureita, tarkista yhteys. Erillisessä Docker-asennuksessa syötä Home Assistantin osoite ja käyttöoikeustunnus.
2. **Laturi**. Valitse yhteystapa alla olevasta taulukosta. Tarkista virran ala- ja yläraja sekä vaiheiden määrä omasta asennuksestasi. Kun vaihdat demosta tai seurannasta oikean laturin ohjaukseen, Lataamo valitsee **Pois**-tilan ja voi keskeyttää käynnissä olevan latauksen.
3. **Hinta**. Valitse pörssisähkö, kiinteä hinta tai Home Assistantin hinta-anturi. Suomen Nord Pool -hinta-alue on **FI**. Avaa **Siirto ja sähkövero** ja tarkista hinnat omalta laskultasi.
4. **Auto**. Anna autolle nimi, akun käytettävissä oleva kapasiteetti ja latausraja. Jos valitset auton varaustason anturin, voit suunnitella latauksen prosentteina. Ilman varaustietoa käytä kilowattitunteja.
5. **Yhteenveto**. Tarkista ensin varoitukset. **Muokkaa** vie suoraan haluamaasi vaiheeseen. Valitse lopuksi **Avaa kojelauta**.

**Tallenna ja jatka** ottaa vaiheen käyttöön heti. Takaisin ja Ohita hylkäävät nykyisen vaiheen tallentamattomat muutokset. Kun päivität sivun samassa välilehdessä, pääset takaisin nykyiseen vaiheeseen tallennetuilla arvoilla.

## Mikä yhteystapa sopii laturilleni?

| Tilanne | Valinta |
| --- | --- |
| Laturiin voi määrittää oman OCPP-palvelimen ja laturi tukee latausprofiileja | **Sisäänrakennettu OCPP**. Syötä laturiin Lataamon näyttämä osoite. Tarkista, lisääkö laturi itse tunnuksen osoitteen loppuun. |
| Laturia voi ohjata Home Assistantissa kytkimellä tai valikolla ja virtarajaa voi säätää ampeereina | **Home Assistant -entiteetit**. Tarkista, kumpi kytkimen asento sallii latauksen. [V2C Trydan ja go-eCharger](latauslukitus.md#v2c-trydan-ja-go-echarger) |
| Toinen järjestelmä ohjaa latausta tai saat laturilta vain mittaustietoja | **Vain seuranta**. Valitse Home Assistantista laturin tila-, teho- tai energia-anturi. |
| Haluat kokeilla ilman laturia | **Demo**. |

Jos haluat hyödyntää aurinkoylijäämää, valitse alussa **Lisää verkkomittari ja aurinkosähkö**. Tarkista, että mittari näyttää verkosta otetun ja verkkoon syötetyn tehon oikein. Voit lisätä nämä tiedot myöhemmin yhteenvedosta tai asetuksista. Lataamo ei suojaa talon pääsulakkeita. Pidä asennuksen oma kuormanhallinta käytössä.

## Ensimmäinen lataus ja myöhemmät muutokset

Varmista, että latausta ohjaa vain yksi järjestelmä. Kytke auto, tarkista kaapelin tila ja valitse oma autosi. Kokeile **Heti** ja sitten **Pois**. Varmista laturista, että lataus käynnistyy ja pysähtyy. Jos haluat hyväksyä jokaisen kytkennän erikseen, [ota latauslukitus käyttöön](latauslukitus.md).

Avaa **Asetukset** ja hae esimerkiksi sanalla *siirto*, *OCPP* tai *MQTT*. Voit vaihtaa osiota yläreunan valikosta. **Tallenna** ottaa kaikkien osioiden muutokset käyttöön. **Kumoa** palauttaa tallennetut arvot. Jos jokin tieto puuttuu, tallennuspalkin **Muokkaa**-linkki vie oikeaan osioon.

## Vaalea ja tumma teema

Valitse yläpalkin teemavalikosta **Automaattinen**. Puhelimessa valinta löytyy kohdasta **Lisää → Teema**. Lataamo seuraa Home Assistantin vaaleaa tai tummaa tilaa heti. Erillisessä asennuksessa tai jos upotus ei välitä väritilaa, Lataamo seuraa selaimen asetusta.

Voit myös valita tähän selaimeen **Vaalea** tai **Tumma**. Ylläpitäjä voi asettaa yhteisen oletuksen kohdassa **Asetukset → Yleiset → Oletusteema**. Valitse teemavalikosta oletukseksi merkitty vaihtoehto, kun haluat palata yhteiseen asetukseen.

## Jos Lataamo sammuu muutaman minuutin kuluttua käynnistyksestä

Jos Home Assistantin sovelluslokissa näkyy osoitteesta `172.30.32.2` toistuvasti `GET /api/health` ja `403 Forbidden`, päivitä **Lataamo EV Charger** -sovellus versioon 0.25.1 tai uudempaan. Pelkkä HACS-integraation päivitys ei korjaa sovellusta.

Tarkista sovelluksen tietosivulta, että automaattinen käynnistys ja **Watchdog** ovat päällä. Käynnistä sovellus tarvittaessa. Tarkista noin viiden minuutin kuluttua, että myös osoitteesta `172.30.32.2` tulevat terveystarkistukset saavat vastauksen `200 OK`. Jos sovellus sammuu edelleen, tarkista Supervisorin loki samalta ajalta.
