// front와 server가 함께 쓰는 타입·규격·상수.
// 키링 위젯은 서버가 만든다 (docs/ARCHITECTURE.md D2): 기능 정의서·카탈로그·위젯 만들기·키링 메시지 인코딩이 여기 있어
// 서버(위젯 생성)와 앱(설정 화면·미리보기)이 같은 코드를 쓴다.
export * from './adapter';
export * from './transit';
export * from './meal';
export * from './gate';
export * from './protocol';
export * from './functions/types';
export * from './functions/template';
export * from './functions/catalog';
export * from './bytes';
export * from './adapters/basic';
export * from './widgets';
