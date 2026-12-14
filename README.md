# 포켓몬 카드 바인더

index.html을 열면 정적 페이지로 동작합니다. 카드 등록에서 포켓몬 이름을 입력한 뒤 레어도를 고르고 이미지를 선택합니다. 빈칸을 누르면 해당 위치에 등록됩니다. 같은 카드를 다른 칸에 넣거나 상세 화면에서 수량을 늘릴 수 있습니다. ＋로 3×3 페이지를 추가하고 −로 현재 빈 페이지를 삭제합니다.

보유 기록은 브라우저 localStorage의 pokemon-binder-v3에 저장됩니다. 기존 pokemon-binder-v2 기록은 순서대로 9칸씩 불러옵니다. 최초 실행 시 이전 pokemon-evolution-dashboard-v1의 보유 카드를 텍스트로 표시합니다. 원본 기록은 그대로 유지됩니다.

## 검색 자료

cards.js는 2026년 12월 14일 기준으로 정리한 5,744개 이미지 경로와 검색용 정보입니다. 이미지 파일은 저장소에 포함하지 않으며 조회 시 [포켓몬 카드 게임 공식 사이트](https://pokemoncard.co.kr/cards)에서 직접 불러옵니다.

공식 한국판 이미지 경로의 세트 코드와 번호를 [TCGdex cards-database](https://github.com/tcgdex/cards-database)의 data-asia 카드 정보와 대조했습니다. 한국어 이름은 [PokéAPI](https://github.com/PokeAPI/pokeapi)의 pokemon_species_names.csv를 이용했습니다. 검색 이름은 포켓몬 종 이름 위주로 단순화했습니다. 일본판 자료와 한국판의 차이로 일부 이름과 레어도가 다를 수 있습니다. 매칭하지 못한 카드와 일부 프로모션 카드는 제외했습니다. 신제품 추가 시 검색 자료를 별도로 갱신해야 합니다.
